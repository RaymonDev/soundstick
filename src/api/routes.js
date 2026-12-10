import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  APP_VERSION,
  LIMITS,
  PUBLIC_DIR,
  SERVER_HOST,
  TMP_DIR,
  ensureDataDirs,
  loadSettings,
  saveSettings
} from '../config.js';
import { checkFfmpeg, probeMedia } from '../media/ffmpeg.js';
import { buildSoundSticker } from '../media/builder.js';
import { computeWaveform } from '../media/audio.js';
import { checkYtDlp, downloadVideo, parseTimestamp, parseVideoUrl } from '../media/download.js';
import { tr } from '../i18n.js';

const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ogg': 'audio/ogg; codecs=opus',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
});

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// -------------------------------------------------------------------------
// Protección para un servidor local: evita que cualquier web abierta en el navegador
// (CSRF) o un ataque de DNS rebinding pueda usar la API para enviar mensajes,
// cerrar la sesión o cambiar ajustes.
// -------------------------------------------------------------------------
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const BOUND_TO_LOOPBACK = LOOPBACK_HOSTNAMES.has(SERVER_HOST) || SERVER_HOST.startsWith('127.');
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostnameOf(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return null;
  }
}

export function checkRequestOrigin(req, pathname) {
  const method = req.method || 'GET';
  const hostHeader = String(req.headers.host || '');

  // DNS rebinding: con el servidor en loopback solo se aceptan nombres de host locales.
  if (BOUND_TO_LOOPBACK) {
    const hostname = hostnameOf(hostHeader);
    if (!hostname || !(LOOPBACK_HOSTNAMES.has(hostname) || hostname.startsWith('127.'))) {
      return tr('Host no permitido.', 'Host not allowed.');
    }
  }

  const fetchSite = req.headers['sec-fetch-site'];
  if (pathname.startsWith('/api/') && (fetchSite === 'cross-site' || fetchSite === 'same-site')) {
    return tr('Petición bloqueada: procede de otra web.', 'Request blocked: it comes from another website.');
  }

  if (!SAFE_METHODS.has(method)) {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let originHost = null;
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = null;
      }
      if (!originHost || originHost !== hostHeader) {
        return tr('Petición bloqueada: el origen no coincide con SoundStick Studio.', 'Request blocked: the origin does not match SoundStick Studio.');
      }
    }
  }
  return null;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBodyBuffer(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;

    req.on('data', (chunk) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) {
        done = true;
        const err = new Error(tr(`El envío excede el límite de ${Math.round(maxBytes / (1024 * 1024))} MB.`, `The request exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`));
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, 512 * 1024);
  if (!buf.length) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw httpError(400, tr('JSON inválido en el cuerpo de la petición.', 'Invalid JSON in the request body.'));
  }
}

async function readMultipartFormData(req) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw httpError(400, tr('Se esperaba Content-Type: multipart/form-data.', 'Expected Content-Type: multipart/form-data.'));
  }
  const buf = await readBodyBuffer(req, LIMITS.MAX_UPLOAD_BYTES * 2);
  const response = new Response(buf, { headers: { 'content-type': contentType } });
  let form;
  try {
    form = await response.formData();
  } catch {
    throw httpError(400, tr('No se pudo leer el formulario multipart.', 'Could not read the multipart form.'));
  }
  for (const value of form.values()) {
    if (typeof value !== 'string' && value.size > LIMITS.MAX_UPLOAD_BYTES) {
      throw httpError(413, tr(`"${value.name || 'archivo'}" supera el límite de ${Math.round(LIMITS.MAX_UPLOAD_BYTES / (1024 * 1024))} MB por archivo.`, `"${value.name || 'file'}" exceeds the ${Math.round(LIMITS.MAX_UPLOAD_BYTES / (1024 * 1024))} MB per-file limit.`));
    }
  }
  return form;
}

function contentDisposition(filename) {
  const ascii = filename.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function safeExtFromName(filename, fallback = '.bin') {
  const ext = path.extname(String(filename || '')).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : fallback;
}

async function writeUploadedFile(fileEntry, destBase) {
  const ext = safeExtFromName(fileEntry.name, '.bin');
  const fullPath = `${destBase}${ext}`;
  const ab = await fileEntry.arrayBuffer();
  fs.writeFileSync(fullPath, Buffer.from(ab));
  return fullPath;
}

function serveMediaFile(req, res, filePath, contentType, downloadName = null) {
  if (!fs.existsSync(filePath)) {
    return sendJson(res, 404, { error: tr('Archivo no encontrado', 'File not found') });
  }
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const etag = `W/"${total.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    ETag: etag
  };

  // Revalidación barata: la biblioteca recarga miniaturas a menudo
  if (!downloadName && !req.headers.range && req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  if (downloadName) {
    headers['Content-Disposition'] = contentDisposition(downloadName);
  }

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      let start;
      let end;
      if (!match[1]) {
        // Rango sufijo: "bytes=-500" = los últimos 500 bytes
        start = Math.max(0, total - Number(match[2]));
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      }
      if (start <= end && start < total) {
        res.writeHead(206, {
          ...headers,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': end - start + 1
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
  }

  res.writeHead(200, { ...headers, 'Content-Length': total });
  fs.createReadStream(filePath).pipe(res);
}

function serveStaticFile(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, rel);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    return sendJson(res, 403, { error: tr('Acceso denegado', 'Access denied') });
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    return sendJson(res, 404, { error: tr('Recurso no encontrado', 'Resource not found') });
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(resolved).pipe(res);
}

export function createRequestHandler({ whatsapp, library }) {
  const sseClients = new Set();
  let cachedFfmpeg = null;

  const getFfmpegInfo = async () => {
    if (!cachedFfmpeg) cachedFfmpeg = await checkFfmpeg();
    return cachedFfmpeg;
  };

  // yt-dlp se vuelve a comprobar si faltaba, por si el usuario lo instala con la app abierta
  let cachedYtDlp = null;
  const getYtDlpInfo = async () => {
    if (!cachedYtDlp?.ok) cachedYtDlp = await checkYtDlp();
    return cachedYtDlp;
  };
  let downloadBusy = false;

  const broadcast = (event, payload) => {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(chunk);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  whatsapp.on('state', (state) => broadcast('state', state));
  whatsapp.on('chats', (chats) => broadcast('chats', chats));
  whatsapp.on('log', (entry) => broadcast('log', entry));
  whatsapp.on('library', (items) => broadcast('library', items));

  // Keepalive para conexiones SSE
  const keepaliveTimer = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': ping\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 25_000);
  keepaliveTimer.unref?.();

  // Progreso de construcción por SSE (el cliente envía su propio `progressId`)
  const BUILD_STAGES = Object.freeze({
    upload: { pct: 5, es: 'Archivos recibidos', en: 'Files received' },
    audio: { pct: 12, es: 'Codificando el audio', en: 'Encoding the audio' },
    exif: { pct: 30, es: 'Preparando los metadatos', en: 'Preparing metadata' },
    visual: { pct: 38, es: 'Generando la animación', en: 'Generating the animation' },
    'visual-sample': { pct: 52, es: 'Ajustando calidad y peso', en: 'Balancing quality and size' },
    'visual-encode': { pct: 66, es: 'Codificando la animación final', en: 'Encoding the final animation' },
    verify: { pct: 92, es: 'Comprobando el resultado', en: 'Checking the result' },
    save: { pct: 97, es: 'Guardando en la biblioteca', en: 'Saving to the library' }
  });

  const makeProgressReporter = (progressId) => {
    if (typeof progressId !== 'string' || !/^[a-zA-Z0-9_-]{4,64}$/.test(progressId)) return null;
    return (stage, extra = {}) => {
      const def = BUILD_STAGES[stage];
      if (!def) return;
      const attempt = Number(extra.attempt) || 0;
      broadcast('progress', {
        id: progressId,
        stage,
        pct: Math.min(90, def.pct + Math.max(0, attempt - 1) * 6),
        attempt,
        label: tr(def.es, def.en) + (attempt > 1 ? tr(` (intento ${attempt})`, ` (attempt ${attempt})`) : '')
      });
    };
  };

  async function handler(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return sendJson(res, 400, { error: tr('Ruta mal formada', 'Malformed path') });
    }
    const method = req.method || 'GET';

    const blocked = checkRequestOrigin(req, pathname);
    if (blocked) {
      return sendJson(res, 403, { error: blocked });
    }

    // -------- SSE en tiempo real --------
    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      res.write(`event: state\ndata: ${JSON.stringify(whatsapp.getStatus())}\n\n`);
      res.write(`event: chats\ndata: ${JSON.stringify(whatsapp.getChats())}\n\n`);
      res.write(`event: library\ndata: ${JSON.stringify(library.list())}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // -------- Salud y estado --------
    if (method === 'GET' && pathname === '/api/health') {
      const ffmpeg = await getFfmpegInfo();
      return sendJson(res, 200, {
        ok: true,
        ffmpeg,
        whatsappPhase: whatsapp.phase,
        connected: whatsapp.phase === 'open'
      });
    }

    if (method === 'GET' && pathname === '/api/status') {
      const ffmpeg = await getFfmpegInfo();
      return sendJson(res, 200, {
        ok: true,
        version: APP_VERSION,
        ffmpeg,
        ytdlp: await getYtDlpInfo(),
        whatsapp: whatsapp.getStatus(),
        chats: whatsapp.getChats(),
        settings: loadSettings(),
        library: library.list()
      });
    }

    // -------- Ajustes --------
    if (method === 'GET' && pathname === '/api/settings') {
      return sendJson(res, 200, { ok: true, settings: loadSettings() });
    }
    if (method === 'POST' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const settings = saveSettings(body);
      return sendJson(res, 200, { ok: true, settings });
    }

    // -------- WhatsApp --------
    if (method === 'POST' && pathname === '/api/whatsapp/connect') {
      void whatsapp.connect();
      return sendJson(res, 200, { ok: true, status: whatsapp.getStatus() });
    }
    if (method === 'POST' && pathname === '/api/whatsapp/disconnect') {
      await whatsapp.disconnect();
      return sendJson(res, 200, { ok: true, status: whatsapp.getStatus() });
    }
    if (method === 'POST' && pathname === '/api/whatsapp/logout') {
      await whatsapp.logout();
      return sendJson(res, 200, { ok: true, status: whatsapp.getStatus() });
    }
    if (method === 'POST' && pathname === '/api/whatsapp/reset') {
      void whatsapp.resetSession();
      return sendJson(res, 200, { ok: true, status: whatsapp.getStatus() });
    }
    if (method === 'POST' && pathname === '/api/whatsapp/pairing-code') {
      const { phone } = await readJsonBody(req);
      const code = await whatsapp.requestPairingCode(phone);
      return sendJson(res, 200, { ok: true, code });
    }
    if (method === 'POST' && pathname === '/api/whatsapp/refresh-groups') {
      const count = await whatsapp.refreshGroups();
      return sendJson(res, 200, { ok: true, count, chats: whatsapp.getChats() });
    }
    if (method === 'GET' && pathname === '/api/whatsapp/chats') {
      return sendJson(res, 200, { ok: true, chats: whatsapp.getChats() });
    }

    // -------- Inspección de archivo multimedia --------
    if (method === 'POST' && pathname === '/api/media/probe') {
      ensureDataDirs();
      const form = await readMultipartFormData(req);
      const file = form.get('file');
      if (!file || typeof file === 'string') {
        return sendJson(res, 400, { error: tr('Falta el campo "file".', 'Missing "file" field.') });
      }
      const tmpBase = path.join(TMP_DIR, `probe_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
      const filePath = await writeUploadedFile(file, tmpBase);
      try {
        const info = await probeMedia(filePath);
        // Forma de onda para el editor de tramo (opcional: si falla, se recorta sin ella)
        if (info.hasAudio) {
          // ~50 barras por segundo (entre 160 y 6000) para que el zoom del editor tenga detalle
          const bars = Math.max(160, Math.min(6000, Math.round((Number(info.duration) || 0) * 50)));
          info.waveform = await computeWaveform(filePath, bars, 2000)
            .then((levels) => Array.from(levels))
            .catch(() => null);
        }
        return sendJson(res, 200, { ok: true, info });
      } finally {
        fs.rmSync(filePath, { force: true });
      }
    }

    // -------- Descarga desde YouTube, TikTok o Instagram (MP3 / MP4) --------
    if (method === 'POST' && pathname === '/api/download') {
      const body = await readJsonBody(req);
      const video = parseVideoUrl(body.url);
      if (!video) {
        throw httpError(400, tr('Eso no parece un enlace a un video de YouTube, TikTok o Instagram.', 'That doesn’t look like a link to a YouTube, TikTok or Instagram video.'));
      }
      const format = body.format === 'mp3' ? 'mp3' : 'mp4';
      const start = parseTimestamp(body.start);
      const end = parseTimestamp(body.end);
      if (Number.isNaN(start) || Number.isNaN(end) || (start !== null && end !== null && end <= start)) {
        throw httpError(400, tr('Revisa los tiempos: usa segundos o m:ss, y «Hasta» tiene que ir después de «Desde».', 'Check the times: use seconds or m:ss, and “To” must come after “From”.'));
      }
      if (!(await getYtDlpInfo()).ok) {
        throw httpError(501, tr('yt-dlp no está instalado.', 'yt-dlp is not installed.'));
      }
      if (downloadBusy) throw httpError(409, tr('Ya hay una descarga en curso.', 'A download is already in progress.'));

      downloadBusy = true;
      ensureDataDirs();
      const outDir = path.join(TMP_DIR, `yt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
      fs.mkdirSync(outDir, { recursive: true });
      const cleanup = () => fs.rmSync(outDir, { recursive: true, force: true });
      const progressId = typeof body.progressId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(body.progressId) ? body.progressId : null;
      try {
        const result = await downloadVideo({
          ...video,
          format,
          start,
          end,
          outDir,
          onProgress: progressId ? (pct) => broadcast('progress', { id: progressId, stage: 'download', pct }) : null
        });
        const stat = fs.statSync(result.filePath);
        res.writeHead(200, {
          'Content-Type': format === 'mp3' ? 'audio/mpeg' : 'video/mp4',
          'Content-Length': stat.size,
          'Cache-Control': 'no-store',
          'X-File-Name': encodeURIComponent(result.fileName)
        });
        const stream = fs.createReadStream(result.filePath);
        res.on('close', () => {
          stream.destroy();
          cleanup();
        });
        stream.pipe(res);
      } catch (err) {
        cleanup();
        throw err;
      } finally {
        downloadBusy = false;
      }
      return;
    }

    // -------- Construcción de Sticker con Audio --------
    if (method === 'POST' && pathname === '/api/stickers/build') {
      ensureDataDirs();
      const form = await readMultipartFormData(req);
      const visualFile = form.get('visual');
      const audioFile = form.get('audio');
      const rawOptions = form.get('options');

      if (!visualFile || typeof visualFile === 'string') {
        return sendJson(res, 400, { error: tr('Debes subir un archivo visual (video, GIF o imagen).', 'Upload a visual file (video, GIF or image).') });
      }

      let options = {};
      if (typeof rawOptions === 'string' && rawOptions.trim()) {
        try {
          options = JSON.parse(rawOptions);
        } catch {
          return sendJson(res, 400, { error: tr('El campo "options" no es JSON válido.', 'The "options" field is not valid JSON.') });
        }
      }
      if (!options || typeof options !== 'object' || Array.isArray(options)) options = {};
      // El id del trabajo lo decide siempre el servidor (forma parte de una ruta en disco)
      const { id: _ignoredId, progressId, ...clientOptions } = options;
      const reportProgress = makeProgressReporter(progressId);

      const settings = loadSettings();
      const mergedOptions = {
        packName: settings.packName,
        publisher: settings.publisher,
        emoji: settings.emoji,
        stereo: settings.stereo,
        maxStickerKb: settings.maxStickerKb,
        ...clientOptions
      };

      const uploadDir = path.join(TMP_DIR, `up_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
      fs.mkdirSync(uploadDir, { recursive: true });

      let built = null;
      try {
        const visualPath = await writeUploadedFile(visualFile, path.join(uploadDir, 'visual'));
        const audioPath =
          audioFile && typeof audioFile !== 'string' && audioFile.size > 0
            ? await writeUploadedFile(audioFile, path.join(uploadDir, 'audio'))
            : null;

        reportProgress?.('upload');
        built = await buildSoundSticker({
          visualPath,
          audioPath,
          options: mergedOptions,
          onProgress: reportProgress
        });

        reportProgress?.('save');
        const saved = library.saveFromBuild(built);
        const { webpPath, oggPath, ...pubSticker } = saved;
        broadcast('library', library.list());

        return sendJson(res, 200, { ok: true, sticker: pubSticker });
      } finally {
        fs.rmSync(uploadDir, { recursive: true, force: true });
        if (built?.workDir) {
          fs.rmSync(built.workDir, { recursive: true, force: true });
        }
      }
    }

    // -------- Biblioteca de stickers --------
    if (method === 'GET' && pathname === '/api/stickers') {
      return sendJson(res, 200, { ok: true, stickers: library.list() });
    }

    const mediaMatch = /^\/api\/stickers\/([a-zA-Z0-9_-]+)\/(webp|ogg)$/.exec(pathname);
    if (method === 'GET' && mediaMatch) {
      const [, id, kind] = mediaMatch;
      const item = library.get(id);
      if (!item) return sendJson(res, 404, { error: tr('Sticker no encontrado', 'Sticker not found') });
      const dl = url.searchParams.get('download') === '1';
      const safeName = Array.from(String(item.title || item.id).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')).slice(0, 60).join('').trim() || item.id;
      if (kind === 'webp') {
        return serveMediaFile(req, res, item.webpPath, 'image/webp', dl ? `${safeName}.webp` : null);
      }
      return serveMediaFile(req, res, item.oggPath, 'audio/ogg; codecs=opus', dl ? `${safeName}.ogg` : null);
    }

    const sendMatch = /^\/api\/stickers\/([a-zA-Z0-9_-]+)\/send$/.exec(pathname);
    if (method === 'POST' && sendMatch) {
      const [, id] = sendMatch;
      const item = library.get(id);
      if (!item) return sendJson(res, 404, { error: tr('Sticker no encontrado en la biblioteca', 'Sticker not found in the library') });

      const { target } = await readJsonBody(req);
      if (typeof target !== 'string' || !target.trim()) {
        return sendJson(res, 400, { error: tr('Indica un destino: "self", un chat o un número de teléfono.', 'Give a target: "self", a chat or a phone number.') });
      }
      const result = await whatsapp.sendSticker({
        target,
        webpPath: item.webpPath,
        oggPath: item.oggPath,
        seconds: item.audio?.seconds || 1,
        waveform: item.audio?.waveform || null,
        emoji: item.emoji || '🔊'
      });
      return sendJson(res, 200, { ok: true, result });
    }

    const itemMatch = /^\/api\/stickers\/([a-zA-Z0-9_-]+)$/.exec(pathname);
    if (itemMatch) {
      const [, id] = itemMatch;
      if (method === 'PATCH') {
        const patch = await readJsonBody(req);
        const updated = library.updateMeta(id, patch);
        if (!updated) return sendJson(res, 404, { error: tr('Sticker no encontrado', 'Sticker not found') });
        broadcast('library', library.list());
        return sendJson(res, 200, { ok: true, sticker: updated });
      }
      if (method === 'DELETE') {
        const deleted = library.delete(id);
        if (!deleted) return sendJson(res, 404, { error: tr('Sticker no encontrado', 'Sticker not found') });
        broadcast('library', library.list());
        return sendJson(res, 200, { ok: true });
      }
    }

    // -------- Archivos estáticos de la UI --------
    if (method === 'GET' && !pathname.startsWith('/api/')) {
      return serveStaticFile(res, pathname);
    }

    return sendJson(res, 404, { error: tr('Ruta no encontrada', 'Route not found') });
  }

  return {
    handler: (req, res) => {
      handler(req, res).catch((err) => {
        const code = err.statusCode || 500;
        console.error(`[API ERR] ${req.method} ${req.url}:`, err.message);
        if (!res.headersSent) {
          sendJson(res, code, { error: err.message || tr('Error interno del servidor', 'Internal server error') });
        }
      });
    },
    close: () => {
      clearInterval(keepaliveTimer);
      for (const res of sseClients) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
    }
  };
}
