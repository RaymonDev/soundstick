import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { tr } from '../i18n.js';
import { runFfmpeg } from './ffmpeg.js';

const execFileAsync = promisify(execFile);

// yt-dlp es opcional: solo hace falta para sacar videos de YouTube, TikTok o Instagram.
const YTDLP_BIN = process.env.YTDLP_PATH || 'yt-dlp';
const MAX_FILESIZE = '500M';
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

// Solo estos sitios. `path` deja pasar videos sueltos y no perfiles enteros.
const SITES = [
  {
    id: 'youtube',
    name: 'YouTube',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be'],
    path: /./
  },
  { id: 'tiktok', name: 'TikTok', hosts: ['tiktok.com', 'www.tiktok.com'], path: /^\/(@[^/]*\/(video|photo)\/\d+|t\/\w+)/ },
  { id: 'tiktok', name: 'TikTok', hosts: ['vm.tiktok.com', 'vt.tiktok.com'], path: /^\/\w+/ },
  {
    id: 'instagram',
    name: 'Instagram',
    hosts: ['instagram.com', 'www.instagram.com'],
    path: /^\/([^/]+\/)?(p|tv|share|reels?(?!\/audio\/))\/[\w-]+/
  }
];

export async function checkYtDlp() {
  try {
    const { stdout } = await execFileAsync(YTDLP_BIN, ['--version'], { timeout: 10_000 });
    return { ok: true, version: stdout.trim() };
  } catch {
    return { ok: false };
  }
}

/** Devuelve `{ url, site }` si es un enlace http(s) a un video de un sitio admitido; si no, null. */
export function parseVideoUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const site = SITES.find((s) => s.hosts.includes(url.hostname.toLowerCase()) && s.path.test(url.pathname));
  if (!site) return null;
  if (site.id !== 'youtube') {
    // Fuera los parámetros (igsh, _t…): no hacen falta y sirven para rastrear a quien compartió el enlace
    url.search = '';
    url.hash = '';
    url.protocol = 'https:';
    if (url.hostname === 'tiktok.com') url.hostname = 'www.tiktok.com'; // yt-dlp solo reconoce www
  }
  return { url: url.toString(), site };
}

/** Acepta «83», «83.5», «1:23» o «1:02:03». Vacío → null. Inválido → NaN. */
export function parseTimestamp(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (!/^\d{1,3}(:\d{1,2}){0,2}(\.\d+)?$/.test(text)) return NaN;
  return text.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

function formatArgs(format, site) {
  if (format === 'mp3') {
    // El «solo audio» de TikTok es la canción suelta, no el sonido del video: sacarlo del video
    return ['-f', site.id === 'tiktok' ? 'b/ba' : 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'];
  }
  // H.264 + AAC en MP4 para que el navegador lo pueda previsualizar
  return ['-f', 'bv*+ba/b', '-S', 'vcodec:h264,res:1080,acodec:aac,ext:mp4:m4a', '--merge-output-format', 'mp4'];
}

/** Recorta con FFmpeg local (más preciso y fiable que pedir solo el tramo al sitio). */
async function trimLocally(inputPath, format, start, end) {
  const from = start ?? 0;
  const outPath = inputPath.replace(/(\.\w+)$/, '.clip$1');
  const args = ['-ss', String(from), '-i', inputPath];
  if (end !== null) args.push('-t', String(end - from));
  if (format === 'mp3') {
    args.push('-vn', '-c:a', 'libmp3lame', '-q:a', '2');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart');
  }
  args.push(outPath);
  await runFfmpeg(args, { timeoutMs: 10 * 60_000 });
  fs.rmSync(inputPath, { force: true });
  return outPath;
}

/** Traduce los fallos típicos de yt-dlp a algo que el usuario pueda resolver. */
function explainFailure(stderr, site) {
  const lastError = stderr.split(/\r?\n/).reverse().find((l) => l.startsWith('ERROR:')) || stderr.trim().split(/\r?\n/).pop() || '';
  if (/Unsupported URL|no video in this post|No video formats found/i.test(lastError)) {
    return tr('En ese enlace no hay ningún video (¿son solo fotos?).', 'There’s no video in that link (is it just photos?).');
  }
  if (/unable to obtain file audio codec/i.test(stderr)) {
    return tr('Ese video no tiene sonido.', 'That video has no sound.');
  }
  if (site.id !== 'youtube' && /log ?in|rate-limit|empty media response|not granting access|IP address is blocked|not available/i.test(lastError)) {
    return tr(
      `${site.name} no deja ver este video sin iniciar sesión: puede ser privado, estar restringido o que ${site.name} te haya limitado un rato. SoundStick no usa tu cuenta; prueba más tarde o con otro enlace.`,
      `${site.name} won’t show this video without logging in: it may be private, restricted, or ${site.name} may be limiting you for a while. SoundStick doesn’t use your account; try later or with another link.`
    );
  }
  // \b403\b: los ID de TikTok son tan largos que pueden contener «403»
  if (/\b403\b|Forbidden|Sign in to confirm|nsig|PO Token|Requested format is not available|Unable to extract/i.test(stderr)) {
    return tr(
      `${site.name} rechazó la descarga. Casi siempre se arregla actualizando yt-dlp: winget upgrade yt-dlp.yt-dlp (Windows), brew upgrade yt-dlp (macOS) o pipx upgrade yt-dlp (Linux).`,
      `${site.name} refused the download. Updating yt-dlp almost always fixes it: winget upgrade yt-dlp.yt-dlp (Windows), brew upgrade yt-dlp (macOS) or pipx upgrade yt-dlp (Linux).`
    );
  }
  if (/Private video|Video unavailable|\bage\b|members-only/i.test(lastError)) {
    return tr(`Este video no se puede descargar: ${lastError.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '').slice(0, 200)}`, `This video can’t be downloaded: ${lastError.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '').slice(0, 200)}`);
  }
  return tr(`No se pudo descargar: ${lastError.slice(0, 300)}`, `Could not download it: ${lastError.slice(0, 300)}`);
}

/**
 * Descarga un video (de `parseVideoUrl`) como MP3 o MP4 dentro de `outDir`.
 * `start`/`end` (segundos, opcionales) recortan el resultado a ese tramo.
 */
export async function downloadVideo({ url, site, format, start = null, end = null, outDir, onProgress, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const result = await runYtDlp({ url, site, format, outDir, onProgress, timeoutMs });
  if (start === null && end === null) return result;
  return { ...result, filePath: await trimLocally(result.filePath, format, start, end) };
}

function runYtDlp({ url, site, format, outDir, onProgress, timeoutMs }) {
  const args = [
    '--no-config', // nunca leer configuraciones del usuario (podrían ejecutar comandos)
    '--no-playlist',
    '--playlist-items', '1', // canales o carruseles: solo el primero
    '--newline',
    '--no-mtime',
    '--max-filesize', MAX_FILESIZE,
    '-o', path.join(outDir, '%(title).80B [%(id)s].%(ext)s'),
    ...formatArgs(format, site)
  ];
  if (process.env.FFMPEG_PATH) args.push('--ffmpeg-location', process.env.FFMPEG_PATH);
  args.push('--', url);

  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      finish(reject, new Error(tr('La descarga tardó demasiado.', 'The download took too long.')));
    }, timeoutMs);

    let buffered = '';
    proc.stdout.on('data', (chunk) => {
      buffered += chunk.toString('utf8');
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop();
      for (const line of lines) {
        const m = /\[download\]\s+([\d.]+)%/.exec(line);
        if (m) onProgress?.(Math.min(100, Number(m[1])));
      }
    });
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    proc.on('error', (err) => {
      finish(
        reject,
        err.code === 'ENOENT'
          ? Object.assign(new Error(tr('yt-dlp no está instalado.', 'yt-dlp is not installed.')), { statusCode: 501 })
          : err
      );
    });
    proc.on('close', (code) => {
      if (code !== 0) {
        finish(reject, new Error(explainFailure(stderr, site)));
        return;
      }
      const wanted = format === 'mp3' ? /\.mp3$/i : /\.mp4$/i;
      const file = fs.readdirSync(outDir).find((name) => wanted.test(name));
      if (!file) {
        finish(reject, new Error(tr(`No se descargó nada. ¿Es un directo, o pesa más de ${MAX_FILESIZE}B?`, `Nothing was downloaded. Is it a live stream, or bigger than ${MAX_FILESIZE}B?`)));
        return;
      }
      const filePath = path.join(outDir, file);
      const title = file.replace(/ \[[\w-]{6,}\]\.\w+$/, '').replace(/\.\w+$/, '');
      finish(resolve, { filePath, fileName: file.replace(/ \[[\w-]{6,}\](\.\w+)$/, '$1'), title });
    });
  });
}
