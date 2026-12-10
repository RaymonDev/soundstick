import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIMITS } from '../config.js';
import { tr } from '../i18n.js';
import { runFfmpeg, pipeFrames, probeMedia, hasEncoder } from './ffmpeg.js';
import { createBlockHolder } from './steady.js';
import { parseWebp, injectExifIntoWebp, buildAnimatedWebpFromStill } from './webp.js';

const STICKER_SIZE = LIMITS.STICKER_SIZE;
// libwebp_anim (WebPAnimEncoder) solo guarda lo que cambia entre cuadros; libwebp, cada cuadro entero.
const VIDEO_ENCODER = 'libwebp_anim';
const FALLBACK_ENCODER = 'libwebp';
const COMPRESSION_LEVEL = 4; // el 6 gana un 2 % y tarda 20 veces más
// Fluidez frente a nitidez: se usan los primeros FPS con los que se alcance esa calidad
const FPS_PLAN = Object.freeze([
  { fps: 20, minQuality: 50 },
  { fps: 18, minQuality: 50 },
  { fps: 15, minQuality: 38 },
  { fps: 12, minQuality: 24 },
  { fps: 10, minQuality: 18 },
  { fps: 8, minQuality: 12 },
  { fps: 6, minQuality: 5 },
  { fps: 5, minQuality: 0 }
]);
const PROBE_FPS = 12;
const PROBE_QUALITIES = Object.freeze([12, 30, 55]);
const GOOD_FIT = 0.96; // con este aprovechamiento del límite ya no compensa seguir afinando
const MIN_QUALITY = 1;
const MAX_QUALITY = 88;
// El coste crece menos que linealmente con los FPS (entre cuadros más seguidos cambia menos)
const FPS_COST_EXPONENT = 0.8;

const CROP_ALIGN = Object.freeze({
  center: '(iw-ow)/2:(ih-oh)/2',
  cover: '(iw-ow)/2:(ih-oh)/2',
  top: '(iw-ow)/2:0',
  bottom: '(iw-ow)/2:ih-oh',
  left: '0:(ih-oh)/2',
  right: 'iw-ow:(ih-oh)/2'
});

/**
 * Construye la cadena de filtros FFmpeg para llevar el video/imagen a 512x512 RGBA.
 */
export function buildVisualFilter({
  fps = null,
  fitMode = 'contain',
  cropRect = null,
  freezeExtraSec = 0
} = {}) {
  const parts = [];

  if (fps) {
    parts.push(`fps=${fps}`);
  }

  // Recorte manual normalizado (0..1) si el usuario eligió una región
  if (
    cropRect &&
    Number.isFinite(cropRect.w) &&
    Number.isFinite(cropRect.h) &&
    cropRect.w > 0.05 &&
    cropRect.h > 0.05
  ) {
    const x = Math.max(0, Math.min(0.95, Number(cropRect.x) || 0));
    const y = Math.max(0, Math.min(0.95, Number(cropRect.y) || 0));
    const w = Math.max(0.05, Math.min(1 - x, Number(cropRect.w)));
    const h = Math.max(0.05, Math.min(1 - y, Number(cropRect.h)));
    parts.push(
      `crop=trunc(iw*${w.toFixed(4)}/2)*2:trunc(ih*${h.toFixed(4)}/2)*2:trunc(iw*${x.toFixed(4)}):trunc(ih*${y.toFixed(4)})`
    );
  }

  const align = CROP_ALIGN[fitMode];
  if (align) {
    parts.push(
      `scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=increase`,
      `crop=${STICKER_SIZE}:${STICKER_SIZE}:${align}`,
      'format=rgba'
    );
  } else {
    parts.push(
      `scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=decrease`,
      'format=rgba',
      `pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
    );
  }

  if (freezeExtraSec > 0.05) {
    parts.push(`tpad=stop_mode=clone:stop_duration=${freezeExtraSec.toFixed(3)}`);
  }

  return parts.join(',');
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker)
  );
  return results;
}

/** Calidad con la que se llegaría a `bytes`, interpolando entre tamaños medidos (Map calidad → bytes). */
function qualityForBytes(sizes, bytes) {
  const points = [...sizes].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < points.length; i++) {
    const [q, size] = points[i];
    if (size <= bytes) continue;
    if (i === 0) return q * (bytes / size);
    const [q0, size0] = points[i - 1];
    return q0 + ((q - q0) * Math.log(bytes / size0)) / Math.log(size / size0);
  }
  return points[points.length - 1][0];
}

async function encodeStillImageToAnimatedSticker(
  inputPath,
  outputWebpPath,
  { fitMode, cropRect, durationMs, exifBuffer, maxBytes }
) {
  const tmpStill = `${outputWebpPath}.still.webp`;
  const qualities = [88, 75, 60, 45, 30, 18];
  const vf = buildVisualFilter({ fps: null, fitMode, cropRect });

  try {
    let bestBuf = null;
    let bestQuality = qualities[0];

    for (const q of qualities) {
      bestQuality = q;
      await runFfmpeg([
        '-i', inputPath,
        '-frames:v', '1',
        '-vf', vf,
        '-c:v', 'libwebp',
        '-lossless', '0',
        '-q:v', String(q),
        '-compression_level', '5',
        tmpStill
      ]);

      const stillBuf = fs.readFileSync(tmpStill);
      const animBuf = buildAnimatedWebpFromStill(stillBuf, {
        durationMs,
        exifBuffer,
        maxBytes
      });
      bestBuf = animBuf;
      if (animBuf.length <= maxBytes) break;
    }

    fs.writeFileSync(outputWebpPath, bestBuf);
    const info = parseWebp(bestBuf);

    return {
      webpPath: outputWebpPath,
      sizeBytes: bestBuf.length,
      width: info?.width || STICKER_SIZE,
      height: info?.height || STICKER_SIZE,
      animated: Boolean(info?.animated),
      frames: info?.frames || 1,
      duration: Number((info?.duration || durationMs / 1000).toFixed(3)),
      fps: null,
      quality: bestQuality,
      sourceKind: 'image'
    };
  } finally {
    fs.rmSync(tmpStill, { force: true });
  }
}

/**
 * Convierte imagen fija, GIF o video en un WebP animado 512x512 con EXIF de WhatsApp
 * optimizado automáticamente para mantenerse por debajo de `maxBytes`.
 */
export async function encodeStickerVisual(
  inputPath,
  outputWebpPath,
  {
    startSec = 0,
    durationSec = null,
    audioDurationSec = null,
    syncMode = 'keep', // 'keep' | 'loop' | 'freeze' | 'trim'
    fitMode = 'contain',
    cropRect = null,
    exifBuffer = null,
    maxBytes = LIMITS.DEFAULT_MAX_STICKER_BYTES,
    maxFrames = LIMITS.MAX_FRAMES,
    onProgress = null
  } = {}
) {
  const report = (stage, extra) => {
    if (typeof onProgress === 'function') onProgress(stage, extra);
  };
  const probe = await probeMedia(inputPath);
  if (!probe.hasVideo) {
    throw new Error(tr('El archivo visual no contiene imagen ni video válido.', 'The visual file has no valid image or video.'));
  }

  const exifReserve = (exifBuffer ? exifBuffer.length : 0) + 1024;
  const maxVisualBytes = Math.max(64 * 1024, maxBytes - exifReserve);

  // Caso 1: Imagen fija -> WebP animado válido que dura lo mismo que el audio
  if (probe.isStaticImage) {
    const targetMs = Math.round(
      Math.max(1, Math.min(LIMITS.MAX_DURATION_SECONDS, audioDurationSec || durationSec || 3)) * 1000
    );
    return encodeStillImageToAnimatedSticker(inputPath, outputWebpPath, {
      fitMode,
      cropRect,
      durationMs: targetMs,
      exifBuffer,
      maxBytes
    });
  }

  // Caso 2: Video o GIF / WebP animado
  const sourceDur = probe.duration > 0 ? probe.duration : 3;
  const safeStart = Math.max(0, Number(startSec) || 0);
  const availDur = Math.max(0.25, sourceDur - safeStart);

  let clipDur = durationSec && Number(durationSec) > 0
    ? Math.min(Number(durationSec), availDur, LIMITS.MAX_DURATION_SECONDS)
    : Math.min(availDur, LIMITS.DEFAULT_MAX_DURATION_SECONDS);

  let targetDur = clipDur;
  let loopInput = false;
  let freezeExtraSec = 0;

  if (audioDurationSec && audioDurationSec > 0) {
    if (syncMode === 'loop') {
      targetDur = Math.min(audioDurationSec, LIMITS.MAX_DURATION_SECONDS);
      if (clipDur + 0.08 < targetDur) {
        loopInput = true;
      }
    } else if (syncMode === 'freeze') {
      targetDur = Math.min(audioDurationSec, LIMITS.MAX_DURATION_SECONDS);
      if (clipDur + 0.08 < targetDur) {
        freezeExtraSec = targetDur - clipDur;
      }
    } else if (syncMode === 'trim') {
      targetDur = Math.min(clipDur, audioDurationSec, LIMITS.MAX_DURATION_SECONDS);
    }
  }
  targetDur = Math.max(0.25, targetDur);

  // Preparar fuente recortada si vamos a hacer loop sobre un sub-tramo específico
  let effectiveInput = inputPath;
  let effectiveStart = safeStart;
  const tmpLoopSlice = `${outputWebpPath}.slice.mkv`;
  let createdSlice = false;
  const workDir = fs.mkdtempSync(`${outputWebpPath}.work-`);

  try {
    if (loopInput && (safeStart > 0.01 || clipDur < sourceDur - 0.1)) {
      const sliceArgs = [];
      if (safeStart > 0) sliceArgs.push('-ss', safeStart.toFixed(3));
      sliceArgs.push(
        '-t', clipDur.toFixed(3),
        '-i', inputPath,
        '-an',
        '-c:v', 'ffv1',
        tmpLoopSlice
      );
      await runFfmpeg(sliceArgs);
      effectiveInput = tmpLoopSlice;
      effectiveStart = 0;
      createdSlice = true;
    }

    const encoder = (await hasEncoder(VIDEO_ENCODER)) ? VIDEO_ENCODER : FALLBACK_ENCODER;

    // Fotogramas ya escalados y con lo quieto congelado, sin pérdida: de aquí salen todas las pruebas
    const prepareFrames = async (fps) => {
      const framesPath = path.join(workDir, `frames_${fps}.mkv`);
      if (fs.existsSync(framesPath)) return framesPath;
      const decodeArgs = [];
      if (loopInput) decodeArgs.push('-stream_loop', '-1');
      if (effectiveStart > 0) decodeArgs.push('-ss', effectiveStart.toFixed(3));
      decodeArgs.push(
        '-i', effectiveInput,
        '-t', targetDur.toFixed(3),
        '-an',
        '-vf', buildVisualFilter({ fps, fitMode, cropRect, freezeExtraSec }),
        '-f', 'rawvideo',
        '-pix_fmt', 'bgra',
        'pipe:1'
      );
      const encodeArgs = [
        '-f', 'rawvideo',
        '-pix_fmt', 'bgra',
        '-s', `${STICKER_SIZE}x${STICKER_SIZE}`,
        '-r', String(fps),
        '-i', 'pipe:0',
        '-c:v', 'ffv1',
        framesPath
      ];
      await pipeFrames(
        decodeArgs,
        encodeArgs,
        STICKER_SIZE * STICKER_SIZE * 4,
        createBlockHolder({ width: STICKER_SIZE, height: STICKER_SIZE })
      );
      return framesPath;
    };

    let encodes = 0;
    const concurrency = Math.max(1, os.availableParallelism ? os.availableParallelism() : os.cpus().length);
    const webpPathFor = (fps, quality) => path.join(workDir, `f${fps}q${quality}.webp`);

    /** Codifica con cada calidad y apunta el tamaño real en `sizes`. */
    const encodeAll = async (fps, qualities, sizes) => {
      const framesPath = await prepareFrames(fps);
      const pending = [...new Set(qualities.map((q) => Math.max(MIN_QUALITY, Math.min(MAX_QUALITY, Math.round(q)))))]
        .filter((q) => !sizes.has(q));
      await mapWithConcurrency(pending, concurrency, async (quality) => {
        encodes++;
        const outPath = webpPathFor(fps, quality);
        await runFfmpeg([
          '-r', String(fps),
          '-i', framesPath,
          '-c:v', encoder,
          '-lossless', '0',
          '-q:v', String(quality),
          '-compression_level', String(COMPRESSION_LEVEL),
          '-loop', '0',
          outPath
        ]);
        sizes.set(quality, fs.statSync(outPath).size);
      });
    };

    /** Busca la calidad más alta que cabe a esos FPS, afinando sobre tamaños reales. null si no cabe ninguna. */
    const fitQuality = async (fps, sizes) => {
      for (let round = 0; round < 3; round++) {
        const fits = [...sizes].filter(([, size]) => size <= maxVisualBytes).map(([q]) => q);
        const over = [...sizes].filter(([, size]) => size > maxVisualBytes).map(([q]) => q);
        const low = fits.length ? Math.max(...fits) : MIN_QUALITY - 1;
        const high = over.length ? Math.min(...over) : MAX_QUALITY + 1;
        if (high - low <= 1 || sizes.get(low) >= maxVisualBytes * GOOD_FIT) break;
        const guess = qualityForBytes(sizes, maxVisualBytes);
        const next = [guess - 2, guess, guess + 2, fits.length ? null : MIN_QUALITY, over.length ? null : MAX_QUALITY]
          .filter((q) => q !== null)
          .map(Math.round)
          .filter((q) => q > low && q < high);
        await encodeAll(fps, next.length ? next : [Math.round((low + high) / 2)], sizes);
      }
      const fits = [...sizes].filter(([, size]) => size <= maxVisualBytes).map(([q]) => q);
      return fits.length ? Math.max(...fits) : null;
    };

    const allowed = FPS_PLAN.filter(({ fps }) => fps * targetDur <= maxFrames + 0.5);
    const plan = allowed.length ? allowed : FPS_PLAN.slice(-1);

    // 1) Medir cuánto pesa de verdad este clip a distintas calidades
    report('visual-sample');
    const probeFps = plan.find(({ fps }) => fps <= PROBE_FPS)?.fps ?? plan[plan.length - 1].fps;
    const probeSizes = new Map();
    await encodeAll(probeFps, PROBE_QUALITIES, probeSizes);

    // 2) Elegir los FPS más altos que conserven una calidad digna
    const expectedQuality = (fps) => qualityForBytes(probeSizes, maxVisualBytes / (fps / probeFps) ** FPS_COST_EXPONENT);
    let pick = plan.findIndex(({ fps, minQuality }) => expectedQuality(fps) >= minQuality);
    if (pick < 0) pick = plan.length - 1;

    // 3) Apurar la calidad a esos FPS; si no cabe, bajar un escalón
    let chosen = null;
    for (; pick < plan.length && !chosen; pick++) {
      const { fps } = plan[pick];
      const sizes = fps === probeFps ? probeSizes : new Map();
      const expected = expectedQuality(fps);
      report('visual-encode', { fps, quality: Math.round(expected) });
      await encodeAll(fps, [expected * 0.85, expected * 0.95, expected * 1.05, expected * 1.2], sizes);
      const quality = await fitQuality(fps, sizes);
      if (quality !== null) chosen = { fps, quality };
    }
    // Ni lo más ligero cabe: entregar eso y que la interfaz avise
    if (!chosen) chosen = { fps: plan[plan.length - 1].fps, quality: MIN_QUALITY };
    fs.copyFileSync(webpPathFor(chosen.fps, chosen.quality), outputWebpPath);

    // Inyectar EXIF de WhatsApp (incluye `sound-sha256`, paquete, autor, emojis)
    let finalBuf = fs.readFileSync(outputWebpPath);
    if (exifBuffer) {
      finalBuf = injectExifIntoWebp(finalBuf, exifBuffer);
      fs.writeFileSync(outputWebpPath, finalBuf);
    }

    if (finalBuf.length > LIMITS.MAX_STICKER_BYTES_HARD) {
      throw new Error(
        tr(`El sticker pesa ${(finalBuf.length / 1024).toFixed(1)} KB y excede el máximo de WhatsApp (~960 KB). Reduce la duración del tramo.`, `The sticker is ${(finalBuf.length / 1024).toFixed(1)} KB, over WhatsApp's maximum (~960 KB). Use a shorter segment.`)
      );
    }

    const info = parseWebp(finalBuf);
    return {
      webpPath: outputWebpPath,
      sizeBytes: finalBuf.length,
      width: info?.width || STICKER_SIZE,
      height: info?.height || STICKER_SIZE,
      animated: Boolean(info?.animated),
      frames: info?.frames || 0,
      duration: Number((info?.duration || targetDur).toFixed(3)),
      fps: chosen.fps,
      quality: chosen.quality,
      encodes,
      sourceKind: probe.formatName.includes('gif') ? 'gif' : 'video'
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    if (createdSlice) {
      fs.rmSync(tmpLoopSlice, { force: true });
    }
  }
}
