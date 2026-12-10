# How SoundStick Studio works under the hood

This document explains **what a WhatsApp sticker with sound actually is** and **how SoundStick Studio builds and sends one**, step by step. You don't need to read it to use the app: it's for the curious and for anyone who wants to work on the code.

← [Back to the README](README.md) · [Español](THEORY.es.md)

---

## Contents

1. [What a sound sticker is at the protocol level](#1-what-a-sound-sticker-is-at-the-protocol-level)
2. [Compatibility details we found](#2-compatibility-details-we-found)
3. [The full pipeline](#3-the-full-pipeline)
4. [Step 1 · Audio: 48 kHz PCM → Ogg/Opus + waveform](#step-1--audio-48-khz-pcm--oggopus--waveform)
5. [Step 2 · Image: 512×512 animated WebP within a size budget](#step-2--image-512512-animated-webp-within-a-size-budget)
6. [Step 3 · Still images turned into animated WebP](#step-3--still-images-turned-into-animated-webp)
7. [Step 4 · WhatsApp EXIF (tag `0x5741` + `sound-sha256`)](#step-4--whatsapp-exif-tag-0x5741--sound-sha256)
8. [Step 5 · Protobuf patch in Baileys (`134 → 1 → 26 → 26`)](#step-5--protobuf-patch-in-baileys-134--1--26--26)
9. [Step 6 · Upload, self-check and encrypted send](#step-6--upload-self-check-and-encrypted-send)
10. [Step 7 · Local server, interface and Auto-Bot](#step-7--local-server-interface-and-auto-bot)
11. [Local server security](#local-server-security)
12. [Code architecture](#code-architecture)
13. [Automated tests](#automated-tests)

---

## 1. What a sound sticker is at the protocol level

A native WhatsApp sticker with sound is **not** a `.webp` with audio stuffed inside, nor a disguised `.mp4`. It's **two separate end-to-end encrypted files** tied together inside a single Protobuf message:

1. **A 512×512 animated `.webp` sticker**, uploaded as `sticker` media. Its `EXIF` chunk carries WhatsApp's metadata JSON, including `"sound-sha256"`: the base64 SHA-256 of the **unencrypted** audio file.
2. **An `.ogg` audio file (Opus, 48 kHz)**, uploaded as `audio` media (encrypted with the `"WhatsApp Audio Keys"` HKDF keys, like any voice or audio message).
3. **A Protobuf message** that puts the audio inside the sticker and wraps both in field `134`:

```text
proto.Message {
  35: messageContextInfo { ... }               // stays at the top level
  134 (audioStickerMessage: FutureProofMessage) {
    1 (message: proto.Message) {
      26 (stickerMessage: StickerMessage) {
        1:  url
        2:  fileSha256 (32 bytes)
        3:  fileEncSha256 (32 bytes)
        4:  mediaKey (32 bytes)
        5:  mimetype = "image/webp"
        6:  height = 512
        7:  width = 512
        8:  directPath
        9:  fileLength
        10: mediaKeyTimestamp
        13: isAnimated = true
        17: contextInfo (optional, e.g. replies)
        18: stickerSentTs
        19: isAvatar = false
        20: isAiSticker = false
        21: isLottie = false
        24: varint = 0                         // present on native sound stickers
        25: bytes  = UTF-8 emoji (e.g. "🔊")   // optional
        26: AudioMessage {
              1:  url
              2:  mimetype = "audio/ogg; codecs=opus"
              3:  fileSha256 (32 bytes)
              4:  fileLength
              5:  seconds (>= 1)
              // field 6 (ptt) NOT set: it's not a voice note
              7:  mediaKey (32 bytes)
              8:  fileEncSha256 (32 bytes)
              9:  directPath
              10: mediaKeyTimestamp
              18: streamingSidecar (if the upload returns one)
              19: waveform (64 bytes, values 0..100)
            }
      }
    }
  }
}
```

In WhatsApp's binary stanza the message travels exactly like a regular sticker: `<message type="media">` with `<enc mediatype="sticker">`.

## 2. Compatibility details we found

| Detail | What happens otherwise |
|---|---|
| **`134 → 1 → 26`** wrapper | With the `AudioMessage` in field `26` of a top-level `stickerMessage` (no `134`), it works on some Android clients but **arrives silent on iPhone**. With the wrapper it works on Android, iOS and WhatsApp Web. |
| Exact **`"audio/ogg; codecs=opus"`** mimetype | With plain `"audio/ogg"` the sticker shows up but makes no sound. |
| **No `ptt`** | Native sound stickers don't carry `ptt: true`. |
| `.webp` **≤ ~1 MB** | Above that, the server answers `HTTP 413`. Targeting **≤ 500 KB** works on every client. |
| `.ogg` **< 1,000,000 bytes** | WhatsApp Web stops playing it. SoundStick enforces a strict **950,000-byte** cap. |
| **Always animated** | Every sound sticker we've observed is animated. A still image is packed as an animated WebP so it plays on every client. |

> The format isn't officially documented and Meta can change it. What's described here matches the multi-device protocol as observed in late 2026.

---

## 3. The full pipeline

It's coordinated by [`src/media/builder.js`](src/media/builder.js) (building) and [`src/whatsapp/sender.js`](src/whatsapp/sender.js) (sending):

```mermaid
flowchart LR
    A[Video / GIF / Image<br/>+ audio or microphone] --> B[1. Audio 48 kHz PCM → Ogg/Opus]
    B --> C[Audio SHA-256<br/>+ 64-bar waveform]
    C --> D[4. TIFF EXIF 0x5741<br/>with sound-sha256]
    A --> E[2-3. 512×512 animated WebP<br/>≤ 500 KB]
    D --> E
    B --> F[6. E2E upload: audio + sticker]
    E --> F
    F --> G[5. Protobuf patch 134→1→26→26<br/>+ self-check]
    G --> H[relayMessage<br/>mediatype=sticker]
```

While building, the server streams progress events over SSE (`audio`, `exif`, `visual`, `visual-sample`, `visual-encode`, `verify`, `save`), which the interface shows in its progress bar.

---

## Step 1 · Audio: 48 kHz PCM → Ogg/Opus + waveform

[`src/media/audio.js`](src/media/audio.js)

1. **Clean 48 kHz PCM (`pcm_s16le`)**
   - FFmpeg with `-vn -map 0:a:0` drops any video track or embedded cover art. Without this, an MP3 with cover art produces a Theora stream next to the Opus one, and WhatsApp won't play it.
   - `aresample=48000:first_pts=0` normalizes timestamps; the chosen volume is applied, plus an **8 ms** fade at the start and end (`afade`) to avoid clicks when trimming.
2. **Ogg/Opus with automatic size control**
   - `libopus` at 48 kHz, no metadata (`-map_metadata -1`), **32 kbps mono** by default or **64 kbps stereo** if enabled.
   - If the result exceeds 950,000 bytes, the bitrate steps down (`48k → 32k → 24k → 16k → 12k`, switching to mono if needed) until it fits.
3. **Derived data**
   - Base64 SHA-256 of the unencrypted `.ogg` (goes into the EXIF as `"sound-sha256"`).
   - Decoding to 8 kHz mono PCM to compute the **64 waveform bars**, normalized from `0` to `100`.

## Step 2 · Image: 512×512 animated WebP within a size budget

[`src/media/sticker.js`](src/media/sticker.js)

- **`libwebp_anim`, with `libwebp` as a fallback**: WebP has no real motion compensation, so frame-by-frame `libwebp` stores every frame whole (all keyframes) and the size grows linearly with the FPS. `libwebp_anim` (libwebp's `WebPAnimEncoder`) stores only the rectangle that changed from the previous frame. On a 10 s 360p clip at the same quality it weighed ~3× less (300 KB vs 960 KB), which under the 500 KB limit means going from 6 fps to 12 fps with better quality. Measured per 16×16 block against the source, it showed no ghosting. If the installed FFmpeg lacks `libwebp_anim`, the planner falls back to `libwebp`.
- **512×512 RGBA framing**
  - `contain` (full): scales while keeping the aspect ratio and pads with transparency.
  - `cover` / `top` / `bottom` / `left` / `right` (and a normalized `cropRect`): exact square crop.
- **Syncing with a separate audio track**
  - `loop`: repeats the animation (`-stream_loop -1`) up to the exact audio length.
  - `freeze`: holds the last frame (`tpad=stop_mode=clone`).
  - `trim` / `keep`: cuts to the audio length, or leaves both lengths as they are.
- **Quality and FPS planner**
  - Reserves ~2 KB for the EXIF chunk inside the limit (500 KB by default, configurable up to 950 KB).
  - Decodes the clip to 512×512 and **freezes what doesn't really move** ([`steady.js`](src/media/steady.js)): each 16×16 block is compared with what was last shown there and, if the difference is imperceptible (camera noise, compression of the source video), it is repeated as is. Those blocks become almost free, so the bytes go to what moves. At the same size and FPS, quality went from `q≈38` to `q≈70` on a clip with a fixed camera. Comparing with what was *shown* rather than with the previous frame keeps slow changes from piling up into ghosting.
  - Encodes the whole clip at `≤ 12 fps` and three qualities in parallel to learn its real cost, then estimates the quality each frame rate could reach (cost grows with `fps^0.8`).
  - Takes the highest frame rate (`20 → 5`, within `MAX_FRAMES = 180`) that keeps decent quality (`20 fps` needs `q ≥ 50`, `15` needs `38`, `12` needs `24`…) and keeps refining the quality on real sizes until it fills at least 96 % of the limit.

## Step 3 · Still images turned into animated WebP

[`src/media/webp.js`](src/media/webp.js) → `buildAnimatedWebpFromStill`

1. FFmpeg scales or crops the image to a single 512×512 RGBA WebP frame (lowering quality from `88` if needed).
2. The RIFF/WebP container is parsed and the image bitstream is extracted (`ALPH` + `VP8 ` or `VP8L`).
3. A **spec-compliant animated WebP** is assembled by hand:
   - `VP8X` (10 bytes) with the `ANIM (0x02)` + `EXIF (0x08)` + `ALPHA (0x10, if present)` flags and a `511×511` canvas (that is, 512×512).
   - `ANIM` (6 bytes): transparent background, infinite loop.
   - **2 `ANMF` chunks** when both fit in the budget (otherwise 1), splitting the exact audio length in milliseconds, with flag `0x02` (no blending).
   - `EXIF` with WhatsApp's metadata.

## Step 4 · WhatsApp EXIF (tag `0x5741` + `sound-sha256`)

[`src/media/webp.js`](src/media/webp.js) → `buildWhatsAppExif` and `injectExifIntoWebp`

- It builds a standard TIFF block (`II*\0`, one IFD entry with tag `0x5741` "WA", type `UNDEFINED`, the JSON length and offset `26`) followed by the UTF-8 JSON:

  ```json
  {
    "sticker-pack-id": "deterministic-uuid-per-pack-and-author",
    "sticker-pack-name": "SoundStick Studio",
    "sticker-pack-publisher": "SoundStick",
    "emojis": ["🔊"],
    "sound-sha256": "<base64 SHA-256 of the unencrypted .ogg>"
  }
  ```

- On injection, any previous `EXIF` is removed, the `VP8X` chunk gets bit `0x08`, every chunk is padded to an even length (1 padding byte, per RIFF) and the `RIFF` header size is recalculated.
- `parseWhatsAppExif` reads both little-endian (`II`) and big-endian (`MM`) TIFF, so it can also inspect stickers made by WhatsApp Web.
- That's why **editing the name, pack, author or emoji** of a library sticker is instant: only the EXIF is rewritten, nothing is re-encoded.

## Step 5 · Protobuf patch in Baileys (`134 → 1 → 26 → 26`)

[`src/whatsapp/protobuf.js`](src/whatsapp/protobuf.js)

`@whiskeysockets/baileys@7.0.1` doesn't know about field `134` of `proto.Message` or fields `24/25/26` of `StickerMessage`, so it would drop them when encoding. (Its main branch didn't include them either as of December 2026: its `StickerMessage` stops at field `23`.) To solve this without forking the library:

1. **A registry with a 1-hour expiry**, keyed by the sticker's `fileSha256` (`attachSoundToSticker`).
   - Only registered stickers are touched; every other sticker goes out unchanged.
2. **Patch on `proto.Message.encode`**
   - Encodes `stickerMessage` with `StickerMessage.encode` and appends, in wire format:
     - `(24 << 3) | 0` → `varint 0`
     - `(25 << 3) | 2` → UTF-8 emoji (if any)
     - `(26 << 3) | 2` → `AudioMessage.encode(audioMessage)`
   - Wraps the result in `26` → `1` → `134` and writes it **onto the same `writer` it received**, together with the rest of the `Message` fields (e.g. `messageContextInfo`), removing the top-level `stickerMessage`.
   - **Why the same `writer` matters**: `DeviceSentMessage.encode` (the copy synced to your own phone) and `FutureProofMessage.encode` (disappearing messages) call `proto.Message.encode(m.message, w.uint32(...).fork()).ldelim()`. By honoring that `writer`, syncing to your phone and disappearing-message chats just work.
3. **Patch on `proto.Message.decode`**
   - When field `134` arrives, a schema-less reader extracts `134 → 1 → 26`, returns the `stickerMessage` and stores the embedded `AudioMessage` in a `WeakMap`, available through `getEmbeddedAudio()`.
4. **Schema-less wire inspector** (`inspectSoundStickerWire`)
   - Walks the varints and fields of the final buffer and checks that `134 → 1 → 26` exists, that there's no duplicate `stickerMessage` at the root, that `field24 === 0`, the exact `mimetype`, that `fileSha256`, `mediaKey` and `fileEncSha256` are 32 bytes long, and that there's a `directPath`.

### Decryption retries

If a recipient's phone can't decrypt the message, it asks for a resend, and Baileys re-encodes it through `getMessage`. The client stores every sent message **together with its audio** (`rememberSentMessage`), and when handling a retry it **re-registers the audio** with the encoder before returning the message. That way the retry also carries sound, even if more than an hour has passed since the original send.

## Step 6 · Upload, self-check and encrypted send

[`src/whatsapp/sender.js`](src/whatsapp/sender.js)

1. Uploads the `.ogg` with `prepareWAMessageMedia({ audio, mimetype: 'audio/ogg; codecs=opus', ptt: false })`.
2. Uploads the `.webp` with `prepareWAMessageMedia({ sticker, isAnimated: true })`.
3. Checks that every key and hash returned is 32 bytes long and builds the `AudioMessage` (64-byte waveform, `streamingSidecar` if present, no `ptt`) and the `StickerMessage` (512×512, animated).
4. Registers the pair with `attachSoundToSticker(fileSha256, audio, emoji)` and builds the message with `generateWAMessageFromContent`.
5. **Self-check before sending**: it encodes the message and runs `inspectSoundStickerWire()`. If anything is off, it aborts without transmitting anything.
6. Remembers it for possible retries and sends it with `sock.relayMessage(chatJid, message, { messageId })`, which marks the stanza as `mediatype="sticker"`.

## Step 7 · Local server, interface and Auto-Bot

- **Plain Node.js HTTP server**, no frameworks ([`src/server.js`](src/server.js), [`src/api/routes.js`](src/api/routes.js)):
  - Native multipart parsing with `new Response(buffer, { headers }).formData()` and an 80 MB limit per file.
  - `Range` requests (including `bytes=-N`) with `206` responses, and `ETag`/`304` so the browser doesn't re-download what it already has.
  - **Server-Sent Events** (`/api/events`): QR code, connection state, chats, library, activity log and build progress in real time.
  - On startup it clears old leftovers in `data/tmp/` (jobs cut short by a crash). Each build deletes its temporary files when done, even if it fails.
- **WhatsApp client** ([`src/whatsapp/client.js`](src/whatsapp/client.js)):
  - Persistent session (`useMultiFileAuthState` in `data/auth/`) and the current WhatsApp Web version (`fetchLatestBaileysVersion`).
  - QR code as a DataURL and 8-digit pairing code (`requestPairingCode`, waiting until the socket is ready).
  - Group and contact sync, and phone number lookup with `onWhatsApp()`.
  - Optional **Auto-Bot** in your own chat, with loop protection: if you send yourself a video whose caption contains the keyword, it converts it, saves it to the library and replies with the sticker (if the caption includes «cuadrado» or «crop», it crops instead of fitting).
- **Web interface** ([`public/`](public/)): dependency-free HTML, CSS and JavaScript. Drag and drop, paste with `Ctrl+V`, recording with `MediaRecorder`, a segment editor with draggable handles, live framing preview, chat-style preview, light/dark theme, English/Spanish interface ([`public/i18n.js`](public/i18n.js)) and a mobile-friendly layout. The only font (Bricolage Grotesque, OFL license) is bundled in `public/fonts/`, so the page never loads anything from the internet.

## Local server security

The server listens on `127.0.0.1` by default, but that's not enough on its own: any website open in the same browser could try to send requests to `http://127.0.0.1:3456`. So [`src/api/routes.js`](src/api/routes.js) (`checkRequestOrigin`) enforces these rules:

- **DNS rebinding protection**: when bound to loopback, the `Host` header must be `localhost`, `127.0.0.1` or `[::1]`.
- **CSRF protection**: on requests that change something (`POST`, `PATCH`, `DELETE`), any `Origin` header must match the `Host`.
- Requests to `/api/` that the browser marks as `Sec-Fetch-Site: cross-site` or `same-site` are rejected with `403`.
- **Server-generated IDs**: every sticker's ID is always chosen by the server (`stk_<timestamp>_<hex>`), never by the client, so it can't be used to write or delete outside `data/`.
- Static paths are resolved inside `public/`, and paths with invalid encoding return `400`.

## Code architecture

```text
soundstick/
├── iniciar.bat / iniciar.sh  # Launchers: check Node and FFmpeg, install dependencies, open the browser
├── package.json              # ESM, minimal dependencies (baileys, protobufjs, pino, qrcode)
├── src/
│   ├── server.js             # Startup, FFmpeg warning, port-in-use handling and clean shutdown
│   ├── config.js             # Paths (SOUNDSTICK_DATA_DIR), WhatsApp limits and settings
│   ├── i18n.js               # Server message language (English/Spanish)
│   ├── media/
│   │   ├── ffmpeg.js         # Safe calls (execFile/spawn) to ffmpeg and ffprobe
│   │   ├── download.js       # Optional YouTube/TikTok/Instagram download (yt-dlp) and local trimming
│   │   ├── webp.js           # RIFF/WebP, EXIF 0x5741 and still image → animated WebP
│   │   ├── audio.js          # 48 kHz PCM → Ogg/Opus, bitrate control and waveform
│   │   ├── sticker.js        # 512×512 (framing, sync, KB budget)
│   │   ├── steady.js         # Freezes what doesn't move to save size
│   │   └── builder.js        # Orchestrator: audio → EXIF → image → verification
│   ├── whatsapp/
│   │   ├── protobuf.js       # Field 134 encode/decode patch and wire inspector
│   │   ├── sender.js         # E2E upload, self-check and relayMessage
│   │   └── client.js         # Session, QR, 8-digit code, chats, retries and Auto-Bot
│   ├── storage/
│   │   └── library.js        # Local library and EXIF re-tagging without re-encoding
│   └── api/
│       └── routes.js         # REST API, SSE, Range/ETag, security and static files
├── public/                   # Web interface (index.html, styles.css, app.js, i18n.js, favicon.svg, fonts/)
├── test/                     # node:test tests (isolated in a temporary folder)
└── data/                     # Created on first use. Session, library and settings. NEVER pushed to Git
```

## Automated tests

```bash
npm test
```

Uses the built-in `node:test` runner. [`test/setup.js`](test/setup.js) creates a temporary data folder (`SOUNDSTICK_DATA_DIR`) and deletes it afterwards, so **tests never touch your `data/`** (neither your WhatsApp session nor your library). What's covered:

- **`webp.test.js`**: little/big-endian EXIF with `sound-sha256`, and still image → 2-frame animated WebP.
- **`protobuf.test.js`**: `134 → 1 → 26 → 26` encoding and decoding, `DeviceSentMessage`, retries and the send flow with a mock socket.
- **`media.test.js`**: the real FFmpeg pipeline on synthetic media (video, PNG + stereo WAV, GIF with separate looped audio, and a video over 6 s that triggers the planner).
- **`api.test.js`**: the HTTP API end to end (health, probe, build with progress events, `Range`, EXIF editing, deletion) and the security protections (CSRF, `Sec-Fetch-Site`, DNS rebinding and ignored client ID).

It never connects to WhatsApp: sending is tested with a mock socket.
