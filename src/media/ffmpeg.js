import { execFile, spawn } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { tr } from '../i18n.js';

const execFileAsync = promisify(execFile);

const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE_BIN = process.env.FFPROBE_PATH || 'ffprobe';

const DEFAULT_TIMEOUT_MS = 120_000;

export async function checkFfmpeg() {
  try {
    const [ff, fp] = await Promise.all([
      execFileAsync(FFMPEG_BIN, ['-version'], { timeout: 10_000 }),
      execFileAsync(FFPROBE_BIN, ['-version'], { timeout: 10_000 })
    ]);
    return {
      ok: true,
      ffmpeg: ff.stdout.split(/\r?\n/)[0] || 'ffmpeg',
      ffprobe: fp.stdout.split(/\r?\n/)[0] || 'ffprobe'
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message || 'FFmpeg no encontrado en PATH'
    };
  }
}

const encoderCache = new Map();

/** Indica si el FFmpeg instalado incluye un encoder (resultado cacheado). */
export function hasEncoder(name) {
  if (!encoderCache.has(name)) {
    encoderCache.set(
      name,
      execFileAsync(FFMPEG_BIN, ['-hide_banner', '-h', `encoder=${name}`], { timeout: 10_000 })
        .then(({ stdout }) => !/is not recognized|Unknown encoder/i.test(stdout))
        .catch(() => false)
    );
  }
  return encoderCache.get(name);
}

export async function runFfmpeg(args, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(
      FFMPEG_BIN,
      ['-hide_banner', '-loglevel', 'error', '-y', ...args],
      { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }
    );
    return { stdout, stderr };
  } catch (err) {
    const detail = (err.stderr || err.message || '').trim();
    throw new Error(tr(`FFmpeg falló: ${detail.slice(0, 400)}`, `FFmpeg failed: ${detail.slice(0, 400)}`));
  }
}

/**
 * Decodifica con un FFmpeg (a `rawvideo` por stdout), pasa cada cuadro por `onFrame(buffer)`,
 * que puede modificarlo, y lo entrega a un segundo FFmpeg por stdin.
 */
export async function pipeFrames(decodeArgs, encodeArgs, frameBytes, onFrame, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const base = ['-hide_banner', '-loglevel', 'error', '-y'];
  const decoder = spawn(FFMPEG_BIN, [...base, ...decodeArgs], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const encoder = spawn(FFMPEG_BIN, [...base, ...encodeArgs], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  const killBoth = () => {
    decoder.kill('SIGKILL');
    encoder.kill('SIGKILL');
  };
  let stderr = '';
  const exited = (proc) =>
    new Promise((resolve, reject) => {
      proc.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-4000);
      });
      proc.on('error', reject);
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`FFmpeg exit ${code}`))));
    });

  let frame = Buffer.allocUnsafe(frameBytes);
  let used = 0;
  const perFrame = new Transform({
    transform(chunk, _enc, cb) {
      for (let pos = 0; pos < chunk.length; ) {
        const n = Math.min(chunk.length - pos, frameBytes - used);
        chunk.copy(frame, used, pos, pos + n);
        used += n;
        pos += n;
        if (used === frameBytes) {
          onFrame(frame);
          this.push(frame);
          frame = Buffer.allocUnsafe(frameBytes);
          used = 0;
        }
      }
      cb();
    }
  });

  const timer = setTimeout(killBoth, timeoutMs);
  try {
    await Promise.all([exited(decoder), exited(encoder), pipeline(decoder.stdout, perFrame, encoder.stdin)]);
  } catch (err) {
    killBoth();
    const detail = (stderr || err.message || '').trim().slice(0, 400);
    throw new Error(tr(`FFmpeg falló: ${detail}`, `FFmpeg failed: ${detail}`));
  } finally {
    clearTimeout(timer);
  }
}

export function runFfmpegToBuffer(args, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      FFMPEG_BIN,
      ['-hide_banner', '-loglevel', 'error', ...args],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const outChunks = [];
    const errChunks = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      proc.kill('SIGKILL');
      reject(new Error(tr(`FFmpeg excedió el tiempo límite (${timeoutMs} ms)`, `FFmpeg timed out (${timeoutMs} ms)`)));
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk) => errChunks.push(chunk));
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(tr(`No se pudo ejecutar FFmpeg: ${err.message}`, `Could not run FFmpeg: ${err.message}`)));
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        const msg = Buffer.concat(errChunks).toString('utf8').trim();
        reject(new Error(tr(`FFmpeg terminó con código ${code}: ${msg.slice(0, 400)}`, `FFmpeg exited with code ${code}: ${msg.slice(0, 400)}`)));
        return;
      }
      resolve(Buffer.concat(outChunks));
    });
  });
}

function parseFraction(str) {
  if (!str || str === '0/0') return null;
  const parts = String(str).split('/');
  if (parts.length === 2) {
    const n = Number(parts[0]);
    const d = Number(parts[1]);
    return d > 0 ? n / d : null;
  }
  const v = Number(str);
  return Number.isFinite(v) && v > 0 ? v : null;
}

const STILL_CODECS = new Set(['png', 'mjpeg', 'bmp', 'tiff', 'jpeg2000', 'heic', 'avif']);

export async function probeMedia(filePath) {
  const { stdout } = await execFileAsync(
    FFPROBE_BIN,
    [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath
    ],
    { timeout: 20_000, maxBuffer: 5 * 1024 * 1024 }
  );

  const data = JSON.parse(stdout || '{}');
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const format = data.format || {};

  // Ignore attached cover art (disposition.attached_pic === 1) when picking main video stream
  const videoStream = streams.find(
    (s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic === 1)
  );
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const formatDuration = Number(format.duration);
  const videoDuration = videoStream ? Number(videoStream.duration) : NaN;
  const audioDuration = audioStream ? Number(audioStream.duration) : NaN;
  const duration = [formatDuration, videoDuration, audioDuration].find(
    (d) => Number.isFinite(d) && d > 0
  ) || 0;

  const formatName = String(format.format_name || '').toLowerCase();
  const codecName = String(videoStream?.codec_name || '').toLowerCase();
  const nbFrames = Number(videoStream?.nb_frames || 0);

  let isStaticImage = false;
  if (videoStream && !audioStream) {
    if (
      STILL_CODECS.has(codecName) ||
      formatName.includes('image2') ||
      formatName.includes('_pipe') ||
      (codecName === 'webp' && duration <= 0.05 && nbFrames <= 1) ||
      (codecName === 'gif' && nbFrames === 1)
    ) {
      isStaticImage = true;
    }
  }

  return {
    formatName,
    duration,
    sizeBytes: Number(format.size || 0),
    hasVideo: Boolean(videoStream),
    isStaticImage,
    video: videoStream
      ? {
          codec: codecName,
          width: Number(videoStream.width || 0),
          height: Number(videoStream.height || 0),
          fps: parseFraction(videoStream.avg_frame_rate) || parseFraction(videoStream.r_frame_rate) || 0,
          frames: nbFrames
        }
      : null,
    hasAudio: Boolean(audioStream),
    audio: audioStream
      ? {
          codec: String(audioStream.codec_name || '').toLowerCase(),
          channels: Number(audioStream.channels || 1),
          sampleRate: Number(audioStream.sample_rate || 48000),
          duration: Number.isFinite(audioDuration) && audioDuration > 0 ? audioDuration : duration
        }
      : null
  };
}
