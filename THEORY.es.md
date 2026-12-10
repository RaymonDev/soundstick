# Cómo funciona SoundStick Studio por dentro

Este documento explica **qué es exactamente un sticker con sonido de WhatsApp** y **cómo lo fabrica y lo envía SoundStick Studio** paso a paso. No hace falta leerlo para usar la aplicación: es para quien tenga curiosidad o quiera tocar el código.

← [Volver al README](README.es.md) · [English](THEORY.md)

---

## Índice

1. [Qué es un sticker con sonido a nivel de protocolo](#1-qué-es-un-sticker-con-sonido-a-nivel-de-protocolo)
2. [Detalles de compatibilidad descubiertos](#2-detalles-de-compatibilidad-descubiertos)
3. [El pipeline completo](#3-el-pipeline-completo)
4. [Paso 1 · Audio: PCM 48 kHz → Ogg/Opus + forma de onda](#paso-1--audio-pcm-48-khz--oggopus--forma-de-onda)
5. [Paso 2 · Imagen: WebP animado 512×512 con presupuesto de peso](#paso-2--imagen-webp-animado-512512-con-presupuesto-de-peso)
6. [Paso 3 · Imágenes fijas convertidas a WebP animado](#paso-3--imágenes-fijas-convertidas-a-webp-animado)
7. [Paso 4 · EXIF de WhatsApp (tag `0x5741` + `sound-sha256`)](#paso-4--exif-de-whatsapp-tag-0x5741--sound-sha256)
8. [Paso 5 · Parche Protobuf en Baileys (`134 → 1 → 26 → 26`)](#paso-5--parche-protobuf-en-baileys-134--1--26--26)
9. [Paso 6 · Subida, autoverificación y envío cifrado](#paso-6--subida-autoverificación-y-envío-cifrado)
10. [Paso 7 · Servidor local, interfaz y Auto-Bot](#paso-7--servidor-local-interfaz-y-auto-bot)
11. [Seguridad del servidor local](#seguridad-del-servidor-local)
12. [Arquitectura del código](#arquitectura-del-código)
13. [Pruebas automatizadas](#pruebas-automatizadas)

---

## 1. Qué es un sticker con sonido a nivel de protocolo

Un sticker con sonido nativo de WhatsApp **no** es un `.webp` con audio metido dentro ni un `.mp4` disfrazado. Son **dos archivos distintos, cifrados de extremo a extremo**, enlazados dentro de un mismo mensaje Protobuf:

1. **Sticker `.webp` animado de 512×512**, subido como media de tipo `sticker`. En su chunk `EXIF` lleva el JSON de metadatos de WhatsApp, que incluye `"sound-sha256"`: el SHA-256 en base64 del archivo de audio **sin cifrar**.
2. **Audio `.ogg` (Opus, 48 kHz)**, subido como media de tipo `audio` (cifrado con las claves HKDF `"WhatsApp Audio Keys"`, igual que un audio normal).
3. **Un mensaje Protobuf** que mete el audio dentro del sticker y envuelve ambos en el campo `134`:

```text
proto.Message {
  35: messageContextInfo { ... }               // se queda en el nivel superior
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
        17: contextInfo (opcional, p. ej. respuestas)
        18: stickerSentTs
        19: isAvatar = false
        20: isAiSticker = false
        21: isLottie = false
        24: varint = 0                         // presente en los stickers nativos con sonido
        25: bytes  = emoji UTF-8 (ej. "🔊")    // opcional
        26: AudioMessage {
              1:  url
              2:  mimetype = "audio/ogg; codecs=opus"
              3:  fileSha256 (32 bytes)
              4:  fileLength
              5:  seconds (>= 1)
              // campo 6 (ptt) SIN definir: no es una nota de voz
              7:  mediaKey (32 bytes)
              8:  fileEncSha256 (32 bytes)
              9:  directPath
              10: mediaKeyTimestamp
              18: streamingSidecar (si lo devuelve la subida)
              19: waveform (64 bytes con valores 0..100)
            }
      }
    }
  }
}
```

En la estanza binaria de WhatsApp el mensaje viaja exactamente igual que un sticker normal: `<message type="media">` con `<enc mediatype="sticker">`.

## 2. Detalles de compatibilidad descubiertos

| Detalle | Qué pasa si no se cumple |
|---|---|
| Envoltura **`134 → 1 → 26`** | Con el `AudioMessage` en el campo `26` de un `stickerMessage` de nivel superior (sin el `134`) funciona en algunos Android, pero **llega mudo en iPhone**. Con la envoltura funciona en Android, iOS y WhatsApp Web. |
| `mimetype` exacto **`"audio/ogg; codecs=opus"`** | Con `"audio/ogg"` a secas el sticker se ve pero no suena. |
| **Sin `ptt`** | Los stickers con sonido nativos no llevan `ptt: true`. |
| `.webp` **≤ ~1 MB** | Por encima, el servidor responde `HTTP 413`. Apuntar a **≤ 500 KB** garantiza que funcione en todos los clientes. |
| `.ogg` **< 1.000.000 bytes** | WhatsApp Web deja de reproducirlo. Aquí se aplica un tope estricto de **950.000 bytes**. |
| **Siempre animado** | Todos los stickers con sonido observados son animados. Una imagen fija se empaqueta como WebP animado para que suene en todos los clientes. |

> El formato no está documentado oficialmente y Meta puede cambiarlo. Lo descrito aquí corresponde al protocolo multidispositivo observado a finales de 2026.

---

## 3. El pipeline completo

Lo coordina [`src/media/builder.js`](src/media/builder.js) (construcción) y [`src/whatsapp/sender.js`](src/whatsapp/sender.js) (envío):

```mermaid
flowchart LR
    A[Video / GIF / Imagen<br/>+ audio o micrófono] --> B[1. Audio PCM 48 kHz → Ogg/Opus]
    B --> C[SHA-256 del audio<br/>+ forma de onda de 64 barras]
    C --> D[4. EXIF TIFF 0x5741<br/>con sound-sha256]
    A --> E[2-3. WebP animado 512×512<br/>≤ 500 KB]
    D --> E
    B --> F[6. Subida E2E: audio + sticker]
    E --> F
    F --> G[5. Parche Protobuf 134→1→26→26<br/>+ autoverificación]
    G --> H[relayMessage<br/>mediatype=sticker]
```

Durante la construcción, el servidor emite eventos de progreso por SSE (`audio`, `exif`, `visual`, `visual-sample`, `visual-encode`, `verify`, `save`), que la interfaz muestra en la barra de progreso.

---

## Paso 1 · Audio: PCM 48 kHz → Ogg/Opus + forma de onda

[`src/media/audio.js`](src/media/audio.js)

1. **PCM limpio a 48 kHz (`pcm_s16le`)**
   - FFmpeg con `-vn -map 0:a:0` descarta cualquier pista de video o carátula incrustada. Sin esto, un MP3 con portada genera un stream Theora junto al Opus y WhatsApp no lo reproduce.
   - `aresample=48000:first_pts=0` normaliza las marcas de tiempo; se aplica el volumen elegido y un fundido de **8 ms** al principio y al final (`afade`) para evitar clics al recortar.
2. **Ogg/Opus con ajuste automático de peso**
   - `libopus` a 48 kHz, sin metadatos (`-map_metadata -1`), **32 kbps mono** por defecto o **64 kbps estéreo** si se activa.
   - Si el resultado supera 950.000 bytes, baja el bitrate (`48k → 32k → 24k → 16k → 12k`, pasando a mono si hace falta) hasta que cabe.
3. **Datos derivados**
   - SHA-256 en base64 del `.ogg` sin cifrar (irá al EXIF como `"sound-sha256"`).
   - Decodificación a PCM mono de 8 kHz para calcular las **64 barras de forma de onda** normalizadas de `0` a `100`.

## Paso 2 · Imagen: WebP animado 512×512 con presupuesto de peso

[`src/media/sticker.js`](src/media/sticker.js)

- **`libwebp_anim`, con `libwebp` como respaldo**: WebP no tiene compensación de movimiento real, así que `libwebp` cuadro a cuadro guarda cada fotograma entero (todos son clave) y el peso crece en proporción a los FPS. `libwebp_anim` (el `WebPAnimEncoder` de libwebp) guarda solo el rectángulo que cambia respecto al cuadro anterior. En un clip de 10 s a 360p y a la misma calidad pesó ~3× menos (300 KB frente a 960 KB), lo que con el límite de 500 KB supone pasar de 6 fps a 12 fps y con más calidad. Medido por bloques de 16×16 frente al original, no dejó fantasmas. Si el FFmpeg instalado no trae `libwebp_anim`, el planificador vuelve a `libwebp`.
- **Encuadre 512×512 RGBA**
  - `contain` (completo): escala manteniendo proporción y rellena con transparencia.
  - `cover` / `top` / `bottom` / `left` / `right` (y `cropRect` normalizado): recorte cuadrado exacto.
- **Sincronización con un audio externo**
  - `loop`: repite la animación (`-stream_loop -1`) hasta la duración exacta del audio.
  - `freeze`: congela el último fotograma (`tpad=stop_mode=clone`).
  - `trim` / `keep`: recorta al largo del audio o deja cada duración como está.
- **Planificador de calidad y FPS**
  - Reserva ~2 KB para el chunk EXIF dentro del límite (500 KB por defecto, configurable hasta 950 KB).
  - Decodifica el clip a 512×512 y **congela lo que no se mueve de verdad** ([`steady.js`](src/media/steady.js)): cada bloque de 16×16 se compara con lo último que se mostró ahí y, si la diferencia es imperceptible (ruido de cámara, compresión del video original), se repite tal cual. Esos bloques salen casi gratis y el peso se gasta en lo que se mueve. Con el mismo peso y los mismos FPS, la calidad pasó de `q≈38` a `q≈70` en un clip con cámara fija. Comparar con lo *mostrado*, y no con el cuadro anterior, evita que los cambios lentos se acumulen en fantasmas.
  - Codifica el clip entero a `≤ 12 fps` y tres calidades en paralelo para saber cuánto pesa de verdad, y estima qué calidad alcanzaría cada velocidad (el coste crece con `fps^0,8`).
  - Se queda con los FPS más altos (`20 → 5`, dentro de `MAX_FRAMES = 180`) que conservan una calidad digna (`20 fps` exige `q ≥ 50`; `15`, `38`; `12`, `24`…) y afina la calidad sobre tamaños reales hasta llenar al menos el 96 % del límite.

## Paso 3 · Imágenes fijas convertidas a WebP animado

[`src/media/webp.js`](src/media/webp.js) → `buildAnimatedWebpFromStill`

1. FFmpeg escala o recorta la imagen a un único cuadro WebP 512×512 RGBA (bajando la calidad desde `88` si hace falta).
2. Se parsea el contenedor RIFF/WebP y se extrae el bitstream de imagen (`ALPH` + `VP8 ` o `VP8L`).
3. Se ensambla a mano un **WebP animado conforme a la especificación**:
   - `VP8X` (10 bytes) con los flags `ANIM (0x02)` + `EXIF (0x08)` + `ALPHA (0x10, si aplica)` y lienzo `511×511` (es decir, 512×512).
   - `ANIM` (6 bytes): fondo transparente, bucle infinito.
   - **2 chunks `ANMF`** cuando ambos caben en el presupuesto (si no, 1), repartiendo la duración exacta del audio en milisegundos, con el flag `0x02` (sin mezcla).
   - `EXIF` con los metadatos de WhatsApp.

## Paso 4 · EXIF de WhatsApp (tag `0x5741` + `sound-sha256`)

[`src/media/webp.js`](src/media/webp.js) → `buildWhatsAppExif` e `injectExifIntoWebp`

- Se construye un bloque TIFF estándar (`II*\0`, una entrada IFD con el tag `0x5741` «WA», tipo `UNDEFINED`, longitud del JSON y offset `26`) seguido del JSON en UTF-8:

  ```json
  {
    "sticker-pack-id": "uuid-determinista-por-pack-y-autor",
    "sticker-pack-name": "SoundStick Studio",
    "sticker-pack-publisher": "SoundStick",
    "emojis": ["🔊"],
    "sound-sha256": "<base64 del SHA-256 del .ogg sin cifrar>"
  }
  ```

- Al inyectarlo se elimina cualquier `EXIF` previo, se asegura el chunk `VP8X` con el bit `0x08`, se alinea cada chunk a longitud par (relleno de 1 byte según RIFF) y se recalcula el tamaño de la cabecera `RIFF`.
- `parseWhatsAppExif` lee TIFF little-endian (`II`) y big-endian (`MM`), así que también sirve para inspeccionar stickers creados por WhatsApp Web.
- Por eso **editar el nombre, pack, autor o emoji** de un sticker de la biblioteca es instantáneo: solo se reescribe el EXIF, sin recodificar nada.

## Paso 5 · Parche Protobuf en Baileys (`134 → 1 → 26 → 26`)

[`src/whatsapp/protobuf.js`](src/whatsapp/protobuf.js)

`@whiskeysockets/baileys@7.0.1` no conoce el campo `134` de `proto.Message` ni los campos `24/25/26` de `StickerMessage`, así que los descartaría al codificar. (Su rama principal tampoco los incluía en diciembre de 2026: su `StickerMessage` llega hasta el campo `23`). Para resolverlo sin bifurcar la librería:

1. **Registro con caducidad de 1 hora**, indexado por el `fileSha256` del sticker (`attachSoundToSticker`).
   - Solo se tocan los stickers registrados; cualquier otro sticker sale intacto.
2. **Parche en `proto.Message.encode`**
   - Codifica `stickerMessage` con `StickerMessage.encode` y le añade en formato de cable:
     - `(24 << 3) | 0` → `varint 0`
     - `(25 << 3) | 2` → emoji en UTF-8 (si hay)
     - `(26 << 3) | 2` → `AudioMessage.encode(audioMessage)`
   - Envuelve el resultado en `26` → `1` → `134` y lo escribe **sobre el mismo `writer` recibido**, junto con el resto de campos del `Message` (p. ej. `messageContextInfo`), quitando el `stickerMessage` del nivel superior.
   - **Por qué importa el mismo `writer`**: `DeviceSentMessage.encode` (la copia que se sincroniza con tu propio móvil) y `FutureProofMessage.encode` (mensajes temporales) llaman a `proto.Message.encode(m.message, w.uint32(...).fork()).ldelim()`. Respetando ese `writer`, la sincronización con tu móvil y los chats temporales funcionan sin más.
3. **Parche en `proto.Message.decode`**
   - Si llega un campo `134`, un lector sin esquema extrae `134 → 1 → 26`, devuelve el `stickerMessage` y guarda el `AudioMessage` embebido en un `WeakMap` accesible con `getEmbeddedAudio()`.
4. **Inspector de cable sin esquema** (`inspectSoundStickerWire`)
   - Recorre los varints y campos del buffer final y comprueba: que existe `134 → 1 → 26`, que no hay `stickerMessage` duplicado en la raíz, que `field24 === 0`, el `mimetype` exacto, que `fileSha256`, `mediaKey` y `fileEncSha256` miden 32 bytes y que hay `directPath`.

### Reintentos de descifrado

Si el móvil de un destinatario no puede descifrar el mensaje, pide un reenvío y Baileys vuelve a codificarlo a través de `getMessage`. El cliente guarda cada mensaje enviado **junto con su audio** (`rememberSentMessage`), y al atender el reintento **vuelve a registrar el audio** en el codificador antes de devolver el mensaje. Así el reintento también lleva sonido, aunque haya pasado más de una hora desde el envío original.

## Paso 6 · Subida, autoverificación y envío cifrado

[`src/whatsapp/sender.js`](src/whatsapp/sender.js)

1. Sube el `.ogg` con `prepareWAMessageMedia({ audio, mimetype: 'audio/ogg; codecs=opus', ptt: false })`.
2. Sube el `.webp` con `prepareWAMessageMedia({ sticker, isAnimated: true })`.
3. Comprueba que todas las claves y hashes devueltos miden 32 bytes y construye el `AudioMessage` (forma de onda de 64 bytes, `streamingSidecar` si existe, sin `ptt`) y el `StickerMessage` (512×512, animado).
4. Registra el par con `attachSoundToSticker(fileSha256, audio, emoji)` y genera el mensaje con `generateWAMessageFromContent`.
5. **Autoverificación antes de enviar**: codifica el mensaje y pasa `inspectSoundStickerWire()`. Si algo no cuadra, aborta sin transmitir nada.
6. Lo recuerda para posibles reintentos y lo envía con `sock.relayMessage(chatJid, message, { messageId })`, que marca la estanza como `mediatype="sticker"`.

## Paso 7 · Servidor local, interfaz y Auto-Bot

- **Servidor HTTP nativo de Node.js**, sin frameworks ([`src/server.js`](src/server.js), [`src/api/routes.js`](src/api/routes.js)):
  - Multipart nativo con `new Response(buffer, { headers }).formData()` y límite de 80 MB por archivo.
  - Peticiones `Range` (incluido `bytes=-N`) con respuesta `206`, y `ETag`/`304` para no volver a descargar lo que ya tiene el navegador.
  - **Server-Sent Events** (`/api/events`): QR, estado de la conexión, chats, biblioteca, registro de actividad y progreso de construcción en tiempo real.
  - Al arrancar limpia restos antiguos de `data/tmp/` (trabajos interrumpidos por un cierre brusco). Cada construcción borra sus temporales al terminar, también si falla.
- **Cliente de WhatsApp** ([`src/whatsapp/client.js`](src/whatsapp/client.js)):
  - Sesión persistente (`useMultiFileAuthState` en `data/auth/`) y versión actual de WhatsApp Web (`fetchLatestBaileysVersion`).
  - QR como DataURL y vinculación por código de 8 dígitos (`requestPairingCode`, esperando a que el socket esté listo).
  - Sincronización de grupos y contactos, y resolución de números con `onWhatsApp()`.
  - **Auto-Bot** opcional en tu chat propio, con protección anti-bucle: si te envías un video cuyo texto contiene la palabra clave, lo convierte, lo guarda en la biblioteca y te responde con el sticker (si el texto incluye «cuadrado» o «crop», recorta en vez de encajar).
- **Interfaz web** ([`public/`](public/)): HTML, CSS y JavaScript sin dependencias. Arrastrar y soltar, pegar con `Ctrl+V`, grabación con `MediaRecorder`, editor de tramo con asas arrastrables, vista previa del encuadre en directo, vista previa estilo chat, tema claro/oscuro, interfaz en español e inglés ([`public/i18n.js`](public/i18n.js)) y diseño adaptado a móvil. La única tipografía (Bricolage Grotesque, licencia OFL) va incluida en `public/fonts/`, así que la página nunca carga nada de internet.

## Seguridad del servidor local

El servidor escucha por defecto solo en `127.0.0.1`, pero eso no basta: cualquier web abierta en el mismo navegador podría intentar hacer peticiones a `http://127.0.0.1:3456`. Por eso [`src/api/routes.js`](src/api/routes.js) (`checkRequestOrigin`) aplica estas reglas:

- **Protección contra DNS rebinding**: si el servidor está ligado a loopback, la cabecera `Host` debe ser `localhost`, `127.0.0.1` o `[::1]`.
- **Protección CSRF**: en peticiones que modifican algo (`POST`, `PATCH`, `DELETE`), si llega `Origin` debe coincidir con el `Host`.
- Las peticiones a `/api/` marcadas por el navegador como `Sec-Fetch-Site: cross-site` o `same-site` se rechazan con `403`.
- **Identificadores generados por el servidor**: el id de cada sticker lo decide siempre el servidor (`stk_<timestamp>_<hex>`), nunca el cliente, para que no pueda usarse para escribir o borrar fuera de `data/`.
- Las rutas estáticas se resuelven dentro de `public/` y las rutas con codificación inválida devuelven `400`.

## Arquitectura del código

```text
soundstick/
├── iniciar.bat / iniciar.sh  # Lanzadores: comprueban Node y FFmpeg, instalan dependencias y abren el navegador
├── package.json              # ESM, dependencias mínimas (baileys, protobufjs, pino, qrcode)
├── src/
│   ├── server.js             # Arranque, aviso de FFmpeg, puerto ocupado y cierre limpio
│   ├── config.js             # Rutas (SOUNDSTICK_DATA_DIR), límites de WhatsApp y ajustes
│   ├── i18n.js               # Idioma de los mensajes del servidor (español/inglés)
│   ├── media/
│   │   ├── ffmpeg.js         # Llamadas seguras (execFile/spawn) a ffmpeg y ffprobe
│   │   ├── download.js       # Descarga opcional de YouTube/TikTok/Instagram (yt-dlp) y recorte local
│   │   ├── webp.js           # RIFF/WebP, EXIF 0x5741 e imagen fija → WebP animado
│   │   ├── audio.js          # PCM 48 kHz → Ogg/Opus, ajuste de bitrate y forma de onda
│   │   ├── sticker.js        # 512×512 (encuadre, sincronía, presupuesto de KB)
│   │   ├── steady.js         # Congela lo que no se mueve para ahorrar peso
│   │   └── builder.js        # Orquestador: audio → EXIF → imagen → verificación
│   ├── whatsapp/
│   │   ├── protobuf.js       # Parche encode/decode del campo 134 e inspector de cable
│   │   ├── sender.js         # Subida E2E, autoverificación y relayMessage
│   │   └── client.js         # Sesión, QR, código de 8 dígitos, chats, reintentos y Auto-Bot
│   ├── storage/
│   │   └── library.js        # Biblioteca local y reetiquetado EXIF sin recodificar
│   └── api/
│       └── routes.js         # API REST, SSE, Range/ETag, seguridad y archivos estáticos
├── public/                   # Interfaz web (index.html, styles.css, app.js, i18n.js, favicon.svg, fonts/)
├── test/                     # Pruebas con node:test (aisladas en una carpeta temporal)
└── data/                     # Se crea al usarla. Sesión, biblioteca y ajustes. NUNCA se sube a Git
```

## Pruebas automatizadas

```bash
npm test
```

Usa el ejecutor nativo `node:test`. [`test/setup.js`](test/setup.js) crea una carpeta de datos temporal (`SOUNDSTICK_DATA_DIR`) y la borra al terminar, así que **las pruebas nunca tocan tu `data/`** (ni tu sesión de WhatsApp ni tu biblioteca). Lo que se prueba:

- **`webp.test.js`**: EXIF little/big-endian con `sound-sha256` e imagen fija → WebP animado de 2 cuadros.
- **`protobuf.test.js`**: codificación y decodificación `134 → 1 → 26 → 26`, `DeviceSentMessage`, reintentos y el flujo de envío con un socket simulado.
- **`media.test.js`**: pipeline real con FFmpeg sobre medios sintéticos (video, PNG + WAV estéreo, GIF con otro audio en bucle y video de más de 6 s que activa el planificador).
- **`api.test.js`**: API HTTP de principio a fin (salud, análisis, construcción con eventos de progreso, `Range`, edición EXIF, borrado) y las protecciones de seguridad (CSRF, `Sec-Fetch-Site`, DNS rebinding e id del cliente ignorado).

No se conecta a WhatsApp en ningún momento: el envío se prueba con un socket simulado.
