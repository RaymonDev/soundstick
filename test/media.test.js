import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runFfmpeg, probeMedia } from '../src/media/ffmpeg.js';
import { parseWebp } from '../src/media/webp.js';
import { buildSoundSticker } from '../src/media/builder.js';
import { parseTimestamp, parseVideoUrl } from '../src/media/download.js';
import { createBlockHolder } from '../src/media/steady.js';

test('media pipeline: video with audio -> animated 512x512 WebP + Opus 48kHz + EXIF sound-sha256', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soundstick-media-'));
  const inputVideo = path.join(tmpDir, 'sample.mp4');
  const outDir = path.join(tmpDir, 'out_video');
  try {
    // Sintetizar video de 3 s con audio 440 Hz
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-shortest',
      inputVideo
    ]);

    const res = await buildSoundSticker({
      visualPath: inputVideo,
      outDir,
      options: {
        title: 'Prueba Video',
        packName: 'Pack Test',
        publisher: 'Tester',
        emoji: '🔥',
        visualStartSec: 0,
        visualDurationSec: 2.5,
        fitMode: 'contain',
        maxStickerKb: 500
      }
    });

    assert.equal(res.verified.exifSoundSha256Match, true);
    assert.equal(res.verified.webpUnderBudget, true);
    assert.equal(res.verified.audioUnderLimit, true);
    assert.equal(res.visual.width, 512);
    assert.equal(res.visual.height, 512);
    assert.equal(res.visual.animated, true);
    assert.ok(res.visual.sizeBytes <= 500 * 1024, `WebP excedió 500 KB: ${res.visual.sizeBytes}`);

    // Verificar SHA-256 exacto entre EXIF del WebP y bytes reales del OGG
    const oggBuf = fs.readFileSync(res.oggPath);
    const actualSha = crypto.createHash('sha256').update(oggBuf).digest('base64');
    const webpInfo = parseWebp(fs.readFileSync(res.webpPath));
    assert.equal(webpInfo.exifJson['sound-sha256'], actualSha);
    assert.equal(webpInfo.exifJson['sticker-pack-name'], 'Pack Test');

    // Verificar que el audio es Ogg/Opus 48 kHz mono sin streams extra
    const oggProbe = await probeMedia(res.oggPath);
    assert.equal(oggProbe.hasAudio, true);
    assert.equal(oggProbe.hasVideo, false);
    assert.equal(oggProbe.audio.codec, 'opus');
    assert.equal(oggProbe.audio.sampleRate, 48000);
    assert.equal(oggProbe.audio.channels, 1);

    // Verificar waveform de 64 barras en 0..100
    assert.equal(res.audio.waveform.length, 64);
    assert.equal(Math.max(...res.audio.waveform), 100);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('media pipeline: static PNG + stereo WAV -> 2-frame animated WebP + stereo Opus', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soundstick-img-'));
  const inputPng = path.join(tmpDir, 'pic.png');
  const inputWav = path.join(tmpDir, 'sound.wav');
  const outDir = path.join(tmpDir, 'out_img');
  try {
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'color=c=0xff4466:s=400x260:d=0.1',
      '-frames:v', '1',
      inputPng
    ]);
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'sine=frequency=523:duration=2.4',
      '-f', 'lavfi', '-i', 'sine=frequency=659:duration=2.4',
      '-filter_complex', '[0:a][1:a]amerge=inputs=2[a]',
      '-map', '[a]', '-ac', '2', '-ar', '48000',
      inputWav
    ]);

    const res = await buildSoundSticker({
      visualPath: inputPng,
      audioPath: inputWav,
      outDir,
      options: {
        title: 'Imagen Estéreo',
        fitMode: 'cover',
        stereo: true,
        audioDurationSec: 2.2
      }
    });

    assert.equal(res.visual.sourceKind, 'image');
    assert.equal(res.visual.animated, true);
    assert.equal(res.visual.width, 512);
    assert.equal(res.visual.height, 512);
    assert.equal(res.visual.frames, 2);
    assert.equal(res.audio.channels, 2);
    assert.equal(res.verified.exifSoundSha256Match, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('media pipeline: animated GIF + separate audio (loop) & >6s video triggers smart planner', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soundstick-edge-'));
  const gifFile = path.join(tmpDir, 'anim.gif');
  const audioFile = path.join(tmpDir, 'clip.wav');
  const longVideo = path.join(tmpDir, 'long.mp4');
  try {
    // GIF corto de 1.2 s
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc=size=200x200:rate=10:duration=1.2',
      gifFile
    ]);
    // Audio más largo de 3.2 s
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3.2',
      '-ar', '48000', '-ac', '1',
      audioFile
    ]);

    const looped = await buildSoundSticker({
      visualPath: gifFile,
      audioPath: audioFile,
      outDir: path.join(tmpDir, 'out_loop'),
      options: {
        syncMode: 'loop',
        audioDurationSec: 3.0,
        fitMode: 'contain'
      }
    });
    assert.equal(looped.visual.animated, true);
    assert.ok(looped.visual.duration >= 2.5, `GIF en loop debe acercarse a 3 s, fue ${looped.visual.duration}`);
    assert.equal(looped.verified.exifSoundSha256Match, true);

    const frozen = await buildSoundSticker({
      visualPath: gifFile,
      audioPath: audioFile,
      outDir: path.join(tmpDir, 'out_freeze'),
      options: {
        syncMode: 'freeze',
        audioDurationSec: 3.0
      }
    });
    assert.equal(frozen.visual.animated, true);
    assert.ok(frozen.visual.duration >= 2.5, `GIF freeze debe acercarse a 3 s, fue ${frozen.visual.duration}`);

    // Video ruidoso de 7 s para ejercitar el planificador de muestreo y ajuste < 500 KB
    await runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=512x512:rate=20:duration=7',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=7',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      longVideo
    ]);
    const planned = await buildSoundSticker({
      visualPath: longVideo,
      outDir: path.join(tmpDir, 'out_long'),
      options: {
        visualDurationSec: 7,
        audioDurationSec: 7,
        maxStickerKb: 500
      }
    });
    assert.equal(planned.visual.animated, true);
    assert.ok(planned.visual.sizeBytes <= 500 * 1024, `Video largo debe caber en 500 KB, fue ${planned.visual.sizeBytes}`);
    assert.equal(planned.verified.exifSoundSha256Match, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('steady: freezes noise but lets real changes through, without drifting', () => {
  const W = 32;
  const gray = (v) => Buffer.alloc(W * W * 4, v);
  const hold = createBlockHolder({ width: W, height: W });
  hold(gray(100));
  const noisy = gray(103);
  hold(noisy);
  assert.ok(noisy.equals(gray(100)), 'imperceptible noise is frozen');
  // Cambio pequeño pero nítido en un solo bloque (3×3 píxeles)
  const detail = gray(101);
  for (let y = 2; y < 5; y++) for (let x = 2; x < 5; x++) detail[(y * W + x) * 4] = 250;
  hold(detail);
  assert.equal(detail[(3 * W + 3) * 4], 250, 'small sharp details are kept');
  assert.equal(detail[(20 * W + 20) * 4], 100, 'the other blocks stay frozen');
  // Ni un solo píxel suelto se queda pegado cuando lo que había se va
  hold(detail);
  const speck = gray(101);
  speck[(20 * W + 20) * 4 + 3] = 255;
  hold(speck);
  const gone = gray(101);
  hold(gone);
  assert.equal(gone[(20 * W + 20) * 4 + 3], 101, 'no stuck pixels');
  // Un fundido lento no se queda pegado: siempre a menos de ~6 niveles de lo real
  let last;
  for (let v = 102; v <= 160; v++) {
    last = gray(v);
    hold(last);
    assert.ok(Math.abs(last[(20 * W + 20) * 4] - v) <= 6);
  }
});

test('download: only accepts http(s) links to videos on supported sites', () => {
  const urlOf = (raw) => parseVideoUrl(raw)?.url ?? null;
  assert.equal(urlOf('https://www.youtube.com/watch?v=abc123'), 'https://www.youtube.com/watch?v=abc123');
  assert.equal(urlOf(' https://youtu.be/abc123 '), 'https://youtu.be/abc123');
  assert.ok(urlOf('https://music.youtube.com/watch?v=abc123'));
  // TikTok e Instagram: sin parámetros de rastreo
  assert.equal(urlOf('https://tiktok.com/@some.user/video/6742501081818877190?_t=x&_r=1'), 'https://www.tiktok.com/@some.user/video/6742501081818877190');
  assert.equal(urlOf('https://vm.tiktok.com/ZMabc123/'), 'https://vm.tiktok.com/ZMabc123/');
  assert.equal(urlOf('https://www.instagram.com/reel/Chunk8-jurw/?igsh=x'), 'https://www.instagram.com/reel/Chunk8-jurw/');
  assert.equal(parseVideoUrl('https://www.instagram.com/someone/p/aye83DjauH/').site.id, 'instagram');
  // Perfiles enteros y otros sitios, no
  assert.equal(urlOf('https://www.tiktok.com/@some.user'), null);
  assert.equal(urlOf('https://www.instagram.com/someone/'), null);
  assert.equal(urlOf('https://www.instagram.com/reels/audio/123/'), null);
  assert.equal(urlOf('https://evil.com/?u=youtube.com'), null);
  assert.equal(urlOf('https://youtube.com.evil.com/watch?v=x'), null);
  assert.equal(urlOf('https://tiktok.com.evil.com/@a/video/1'), null);
  assert.equal(urlOf('file:///C:/secret.txt'), null);
  assert.equal(urlOf('--exec calc'), null);
  assert.equal(urlOf('https://user:pass@youtube.com/watch?v=x'), null);
});

test('download: parses optional timestamps', () => {
  assert.equal(parseTimestamp(''), null);
  assert.equal(parseTimestamp('83'), 83);
  assert.equal(parseTimestamp('1:23'), 83);
  assert.equal(parseTimestamp('1:02:03'), 3723);
  assert.equal(parseTimestamp('12.5'), 12.5);
  assert.ok(Number.isNaN(parseTimestamp('1:2:3:4')));
  assert.ok(Number.isNaN(parseTimestamp('abc')));
  assert.ok(Number.isNaN(parseTimestamp('-5')));
});
