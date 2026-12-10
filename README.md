<div align="center">

<img src="public/favicon.svg" width="88" height="88" alt="" />

# SoundStick Studio

**Turn your videos, GIFs, images and audio into WhatsApp stickers with sound, and send them from your regular account.**

Everything runs on your computer. No WhatsApp Business, no betas, no third-party servers.

[![Node.js ≥ 22](https://img.shields.io/badge/Node.js-%E2%89%A5%2022-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![FFmpeg](https://img.shields.io/badge/requires-FFmpeg-007808?logo=ffmpeg&logoColor=white)](https://ffmpeg.org/download.html)
[![Windows · macOS · Linux](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-lightgrey)](#installation)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Español](README.es.md) · **English**

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshot-light.png" />
  <img src="docs/screenshot-dark.png" alt="SoundStick Studio screenshot: sticker creator on the left and a WhatsApp-style preview on the right" width="900" />
</picture>

</div>

---

## What you can do

- **Three ways to make a sticker**
  - **Video with sound**: uses the video's own audio (MP4, MOV, WebM, MKV…).
  - **Image + audio**: a photo or transparent PNG with any sound you like, or one recorded with your microphone.
  - **GIF + other audio**: replace an animation's sound and choose how to match the lengths (loop, hold the last frame, cut to the audio, or leave both as they are).
- **Grab it from YouTube, TikTok or Instagram Reels**: paste a link and get the video as MP4 or just its sound as MP3, optionally only a segment. It drops straight into your sticker, and you can also save the file (needs [yt-dlp](https://github.com/yt-dlp/yt-dlp)).
- **Trim the exact segment** by dragging on the timeline, with the audio's waveform to guide you, and pick the **framing** (whole, crop center, top, bottom…) with a live preview.
- **Listen before sending** in a preview that looks like a WhatsApp chat.
- **Send it in one click** to your own chat, a contact, a group, or any phone number.
- **Local library**: everything you make is saved so you can resend it, rename it, change the pack or emoji, or download the `.webp` and `.ogg`.
- **Optional Auto-Bot**: send a video to your own chat from your phone and your computer replies with the finished sticker.
- **English and Spanish interface**: it follows your browser's language, and the **ES / EN** button at the top switches it.
- Light and dark themes, and a layout that works on small screens.

> [!NOTE]
> Stickers work on **Android, iPhone and WhatsApp Web**. Recipients don't need to install anything: they tap the sticker and it plays.

---

## Installation

### What you need

| | Version | Why |
|---|---|---|
| **[Node.js](https://nodejs.org/)** | 22 or later (tested with 24) | Runs the app |
| **[FFmpeg](https://ffmpeg.org/download.html)** | Any recent build with `libwebp` and `libopus` | Converts video, images and audio |
| **WhatsApp** on your phone | — | Links your account (like WhatsApp Web) |
| **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** *(optional)* | Keep it up to date | Only for downloading from YouTube, TikTok or Instagram. `winget install -e --id yt-dlp.yt-dlp`, `brew install yt-dlp` or `pipx install yt-dlp` |

### Download

Click **Code → Download ZIP** at the top of this page and unzip it, or use Git:

```bash
git clone https://github.com/RaymonDev/soundstick.git
cd soundstick
```

### Windows: double-click

Double-click **`iniciar.bat`**. It checks for Node.js and FFmpeg, offers to install them with `winget` if they're missing, installs dependencies the first time, and opens your browser.

<details>
<summary>I'd rather install Node.js and FFmpeg myself</summary>

```powershell
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Gyan.FFmpeg
```

Close and reopen the terminal so the `PATH` is updated.
</details>

### macOS and Linux

```bash
sh iniciar.sh
```

Same as the `.bat`: checks the requirements, installs dependencies and opens the browser. If something is missing, it tells you how to install it:

```bash
# macOS (Homebrew)
brew install node ffmpeg

# Debian / Ubuntu
sudo apt install ffmpeg
# Node.js 22+: from https://nodejs.org or with nvm / fnm (the apt package is usually outdated)
```

### Manual (any OS)

```bash
npm install
npm start
```

Then open **http://127.0.0.1:3456** in your browser.

---

## How to use it

1. **Link your WhatsApp** with the **Link WhatsApp** button at the top right. On your phone go to **Settings → Linked devices → Link a device** and scan the QR code. If you can't scan, use the **8-digit code** tab.
2. **Pick a mode** and drop your file in (or paste it with <kbd>Ctrl</kbd> + <kbd>V</kbd>).
3. **Adjust the segment** by dragging the timeline handles, and choose the framing.
4. Click **Create sticker**. It takes a few seconds.
5. **Tap the sticker** in the preview to hear it.
6. Click **Send it to me** or search for a chat and send it. On your phone, long-press the sticker and add it to your favorites to keep it handy.

> [!TIP]
> You can create and download stickers without linking WhatsApp, but to play with sound they must be sent from the app: the downloaded files on their own don't carry the link to the audio.

### Auto-Bot (optional)

In **Settings** (the sliders icon), turn on **Auto-Bot** and choose a keyword (`!sticker` by default). Then, from your phone, send a video to your own chat with that keyword in the caption. Your computer converts it and replies with the sticker. If the caption includes `square`, it crops to the center instead of fitting the whole frame. Your computer must be on with the app running.

---

## Troubleshooting

<details>
<summary><b>It says it can't find FFmpeg</b></summary>

Install it (`winget install -e --id Gyan.FFmpeg`, `brew install ffmpeg` or `sudo apt install ffmpeg`) and **close and reopen** the terminal or `iniciar.bat`. If it lives somewhere else, set its path with the `FFMPEG_PATH` and `FFPROBE_PATH` variables.
</details>

<details>
<summary><b>The sticker arrives without sound</b></summary>

- Make sure you sent it **from the app** (not by forwarding the downloaded `.webp`).
- Update WhatsApp on the recipient's phone: old versions don't play stickers with sound.
- The preview should show the **Audio linked** label.
</details>

<details>
<summary><b>The YouTube, TikTok or Instagram download fails</b></summary>

These sites change often and old versions of yt-dlp stop working. Update it: `winget upgrade yt-dlp.yt-dlp` (Windows), `brew upgrade yt-dlp` (macOS) or `pipx upgrade yt-dlp` (Linux). Private, age-restricted and live videos can't be downloaded. SoundStick never uses your accounts, so TikTok and Instagram videos that require logging in won't work either, and Instagram may limit you for a while after several downloads.
</details>

<details>
<summary><b>The QR code doesn't show up or linking fails</b></summary>

To start from scratch: close the app, delete the `data/auth/` folder and open it again. If it still fails, your network may be blocking WhatsApp (some office or university networks do).
</details>

<details>
<summary><b>"Port 3456 is already in use"</b></summary>

The app is probably already open in another window (if you used the launcher, the browser will open it). To run another instance, use a different port: `PORT=4000 npm start` (in PowerShell: `$env:PORT=4000; npm start`).
</details>

<details>
<summary><b>The sticker is too big or looks low quality</b></summary>

WhatsApp limits sticker size. A shorter segment or one with less motion gives better quality. Under **Advanced options** you can raise the limit up to 950 KB, although above 500 KB it may fail on some phones.
</details>

<details>
<summary><b>How do I unlink my computer?</b></summary>

From the app (click your name at the top right → **Log out and unlink**) or from your phone under **Linked devices**. Either one deletes the session.
</details>

---

## Advanced configuration

Optional environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3456` | Local server port |
| `HOST` | `127.0.0.1` | Interface to listen on. ⚠️ Don't change it unless you know what you're doing: there's no password, so anyone on your network could send messages from your WhatsApp |
| `OPEN_BROWSER` | — | `1` opens the browser on startup (the launchers already do this) |
| `NO_BROWSER` | — | `1` prevents opening the browser |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` | Path to FFmpeg if it isn't on your `PATH` |
| `YTDLP_PATH` | `yt-dlp` | Path to yt-dlp if it isn't on your `PATH` |
| `SOUNDSTICK_DATA_DIR` | `./data` | Folder for the session, library and settings |

<details>
<summary><b>Local HTTP API</b></summary>

The interface uses this API, and you can call it from your own scripts too (only from the same computer).

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | FFmpeg and connection status |
| `GET` | `/api/status` | Full state: version, WhatsApp, chats, settings and library |
| `GET` | `/api/events` | Live events (SSE): `state`, `chats`, `library`, `log`, `progress` |
| `GET` · `POST` | `/api/settings` | Read or change settings |
| `POST` | `/api/whatsapp/connect` | Connect or generate the QR code |
| `POST` | `/api/whatsapp/pairing-code` | 8-digit code. Body: `{ "phone": "34…" }` |
| `POST` | `/api/whatsapp/disconnect` | Disconnect without logging out |
| `POST` | `/api/whatsapp/logout` | Log out and unlink (deletes `data/auth/`) |
| `POST` | `/api/whatsapp/reset` | Restart the session |
| `POST` | `/api/whatsapp/refresh-groups` | Re-sync groups |
| `GET` | `/api/whatsapp/chats` | Chat list |
| `POST` | `/api/media/probe` | Analyze a file with `ffprobe` and get its waveform (multipart, field `file`) |
| `POST` | `/api/download` | Download from YouTube, TikTok or Instagram. Body: `{ "url": "…", "format": "mp3" \| "mp4", "start": "0:10", "end": "0:20" }` (times optional). Returns the file |
| `POST` | `/api/stickers/build` | Create a sticker (multipart: `visual`, optional `audio`, JSON `options`) |
| `GET` | `/api/stickers` | Library |
| `GET` | `/api/stickers/:id/webp` · `/ogg` | Serve the file (`?download=1` to download it) |
| `PATCH` · `DELETE` | `/api/stickers/:id` | Change name, pack, author or emoji (no re-encoding), or delete |
| `POST` | `/api/stickers/:id/send` | Send. Body: `{ "target": "self" }`, a chat (`…@s.whatsapp.net`, `…@g.us`) or a phone number |

Requests coming from other websites are rejected with `403`.
</details>

---

## How it works

A WhatsApp sticker with sound is actually **two files** (an animated WebP and an Opus audio file) bundled inside a message in a format that current libraries don't support yet. SoundStick builds both files and patches the message so it arrives with sound on any phone.

**The full step-by-step explanation is in [THEORY.md](THEORY.md)**: the message format, the EXIF with `sound-sha256`, how file size is controlled, the Protobuf patch and the code architecture.

### Development

```bash
npm install
npm test
```

Tests use a temporary data folder and never touch your `data/` or connect to WhatsApp.

---

## Privacy and security

> [!IMPORTANT]
> **We don't want your data.** SoundStick has no servers, accounts, ads or analytics. We don't store your WhatsApp session, contacts, messages, images or audio. We couldn't see them even if we wanted to, because they never reach us.

- **Everything is local.** Your files are processed on your computer. The only thing that leaves it is the sticker you choose to send, and it goes straight to WhatsApp, end-to-end encrypted.
- **The only connections** the app makes are to WhatsApp's servers (to link and send), to GitHub, to look up the current WhatsApp Web version number, and to YouTube, TikTok or Instagram, only when you download a video from them. Nothing else: even the font is bundled, so there are no calls to Google Fonts or any CDN.
- **Your session stays in `data/`.** That folder holds your linked device's keys, your contacts and your library. It's excluded from Git: **never share it**. Anyone with that folder can use your WhatsApp.
- **Only reachable from your computer.** The server listens on `127.0.0.1` and rejects requests from other websites (CSRF and DNS rebinding protection).
- You can unlink your computer at any time from the app or from your phone.

## Legal notice

Independent project, **not affiliated with WhatsApp or Meta**. It uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial WhatsApp client, and an undocumented message format that may change at any time. Using unofficial clients is against WhatsApp's terms of service and, in cases of abuse, can lead to account suspension. Use it in moderation, for personal use, and never for spam or bulk messaging.

- **You're responsible for what you create and send.** Only use videos, images and audio you own or have permission to use, and be respectful to the people who receive your stickers.
- **The download tool is for content you have the right to use** (your own videos, Creative Commons, public domain…). Downloading from YouTube, TikTok or Instagram may go against their terms of service; respect them and creators' copyright.
- **Provided as is, without warranty.** The author isn't liable for account bans, data loss or any other issue arising from its use (see the [license](LICENSE)).
- "WhatsApp" is a trademark of WhatsApp LLC. It's mentioned only to describe what this tool is compatible with.

## License

[MIT](LICENSE)
