<div align="center">

<img src="public/favicon.svg" width="88" height="88" alt="" />

# SoundStick Studio

**Crea stickers con sonido para WhatsApp a partir de tus videos, GIFs, imágenes y audios, y envíalos desde tu cuenta normal.**

Todo se hace en tu ordenador. Sin WhatsApp Business, sin betas y sin servidores de terceros.

[![Node.js ≥ 22](https://img.shields.io/badge/Node.js-%E2%89%A5%2022-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![FFmpeg](https://img.shields.io/badge/requiere-FFmpeg-007808?logo=ffmpeg&logoColor=white)](https://ffmpeg.org/download.html)
[![Windows · macOS · Linux](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-lightgrey)](#instalación)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-blue)](LICENSE)

**Español** · [English](README.md)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-es-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshot-es-light.png" />
  <img src="docs/screenshot-es-dark.png" alt="Captura de SoundStick Studio: creador de stickers a la izquierda y vista previa estilo WhatsApp a la derecha" width="900" />
</picture>

</div>

---

## Qué puedes hacer

- **Tres formas de crear un sticker**
  - **Video con sonido**: usa el audio original del video (MP4, MOV, WebM, MKV…).
  - **Imagen + audio**: una foto o un PNG transparente con el sonido que quieras, o grabado con el micrófono.
  - **GIF + otro audio**: cambia el sonido de una animación y elige cómo encajar las duraciones (repetir, congelar el último cuadro, cortar al audio o dejarlas como están).
- **Sácalo de YouTube, TikTok o Instagram Reels**: pega un enlace y obtén el video en MP4 o solo su sonido en MP3, si quieres solo un tramo. Va directo a tu sticker y además puedes guardar el archivo (necesita [yt-dlp](https://github.com/yt-dlp/yt-dlp)).
- **Recorta el tramo exacto** arrastrando sobre la línea de tiempo, guiándote por la forma de onda del audio, y ajusta el **encuadre** (completo, recortar centro, arriba, abajo…) viendo el resultado al momento.
- **Escúchalo antes de enviarlo** en una vista previa que imita el chat de WhatsApp.
- **Envíalo con un clic** a tu propio chat, a un contacto, a un grupo o a cualquier número.
- **Biblioteca local**: todo lo que creas se guarda para reenviarlo, renombrarlo, cambiar el pack o el emoji, o descargar el `.webp` y el `.ogg`.
- **Auto-Bot opcional**: mándate un video al chat propio desde el móvil y el ordenador te responde con el sticker listo.
- **Interfaz en español e inglés**: sigue el idioma de tu navegador, y el botón **ES / EN** de arriba lo cambia.
- Tema claro y oscuro, y diseño que se adapta a pantallas pequeñas.

> [!NOTE]
> Los stickers funcionan en **Android, iPhone y WhatsApp Web**. Quien los recibe no necesita instalar nada: los toca y suenan.

---

## Instalación

### Lo que necesitas

| | Versión | Para qué |
|---|---|---|
| **[Node.js](https://nodejs.org/)** | 22 o superior (probado con 24) | Ejecutar la aplicación |
| **[FFmpeg](https://ffmpeg.org/download.html)** | Cualquier versión reciente con `libwebp` y `libopus` | Convertir video, imagen y audio |
| **WhatsApp** en el móvil | — | Vincular tu cuenta (como WhatsApp Web) |
| **[yt-dlp](https://github.com/yt-dlp/yt-dlp)** *(opcional)* | Mantenlo actualizado | Solo para descargar de YouTube, TikTok o Instagram. `winget install -e --id yt-dlp.yt-dlp`, `brew install yt-dlp` o `pipx install yt-dlp` |

### Descargar

Pulsa **Code → Download ZIP** arriba en esta página y descomprímelo, o con Git:

```bash
git clone https://github.com/RaymonDev/soundstick.git
cd soundstick
```

### Windows: doble clic

Haz doble clic en **`iniciar.bat`**. Comprueba si tienes Node.js y FFmpeg, se ofrece a instalarlos con `winget` si faltan, instala las dependencias la primera vez y abre el navegador.

<details>
<summary>Prefiero instalar Node.js y FFmpeg a mano</summary>

```powershell
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Gyan.FFmpeg
```

Cierra y vuelve a abrir la terminal para que se actualice el `PATH`.
</details>

### macOS y Linux

```bash
sh iniciar.sh
```

Hace lo mismo que el `.bat`: comprueba los requisitos, instala dependencias y abre el navegador. Si falta algo, te dice cómo instalarlo:

```bash
# macOS (Homebrew)
brew install node ffmpeg

# Debian / Ubuntu
sudo apt install ffmpeg
# Node.js 22+: desde https://nodejs.org o con nvm / fnm (el paquete de apt suele ser antiguo)
```

### Manual (cualquier sistema)

```bash
npm install
npm start
```

Y abre **http://127.0.0.1:3456** en el navegador.

---

## Cómo se usa

1. **Vincula tu WhatsApp** con el botón **Vincular WhatsApp** de arriba a la derecha. En el móvil ve a **Ajustes → Dispositivos vinculados → Vincular un dispositivo** y escanea el QR. Si no puedes escanear, usa la pestaña **Código de 8 dígitos**.
2. **Elige el modo** y arrastra tu archivo (o pégalo con <kbd>Ctrl</kbd> + <kbd>V</kbd>).
3. **Ajusta el tramo** arrastrando las asas de la línea de tiempo y elige el encuadre.
4. Pulsa **Crear sticker**. Tarda unos segundos.
5. **Toca el sticker** en la vista previa para oírlo.
6. Pulsa **Enviármelo a mí** o busca un chat y envíalo. En el móvil, mantén pulsado el sticker y añádelo a favoritos para tenerlo siempre a mano.

> [!TIP]
> Sin vincular WhatsApp también puedes crear stickers y descargarlos, pero para que suenen hay que enviarlos desde la app: los archivos sueltos no llevan el enlace al audio.

### Auto-Bot (opcional)

En **Ajustes** (el icono de los controles deslizantes) activa el **Auto-Bot** y elige una palabra clave (por defecto `!sticker`). Después, desde el móvil, envíate a tu propio chat un video con esa palabra en el texto. El ordenador lo convierte y te responde con el sticker. Si el texto incluye «cuadrado», lo recorta en lugar de encajarlo. El ordenador tiene que estar encendido y con la app abierta.

---

## Problemas frecuentes

<details>
<summary><b>Dice que no encuentra FFmpeg</b></summary>

Instálalo (`winget install -e --id Gyan.FFmpeg`, `brew install ffmpeg` o `sudo apt install ffmpeg`) y **cierra y vuelve a abrir** la terminal o el `iniciar.bat`. Si lo tienes en otra carpeta, indica la ruta con las variables `FFMPEG_PATH` y `FFPROBE_PATH`.
</details>

<details>
<summary><b>El sticker llega sin sonido</b></summary>

- Comprueba que lo has enviado **desde la app** (no reenviando el `.webp` descargado).
- Actualiza WhatsApp en el móvil de quien lo recibe: las versiones antiguas no reproducen stickers con sonido.
- En la vista previa debe aparecer la etiqueta **Audio vinculado**.
</details>

<details>
<summary><b>Falla la descarga de YouTube, TikTok o Instagram</b></summary>

Estos sitios cambian a menudo y las versiones antiguas de yt-dlp dejan de funcionar. Actualízalo: `winget upgrade yt-dlp.yt-dlp` (Windows), `brew upgrade yt-dlp` (macOS) o `pipx upgrade yt-dlp` (Linux). Los videos privados, con restricción de edad o en directo no se pueden descargar. SoundStick nunca usa tus cuentas, así que tampoco funcionan los de TikTok o Instagram que piden iniciar sesión, e Instagram puede limitarte un rato tras varias descargas.
</details>

<details>
<summary><b>El QR no aparece o la vinculación falla</b></summary>

Para empezar de cero: cierra la app, borra la carpeta `data/auth/` y vuelve a abrirla. Si sigue fallando, puede que tu red bloquee la conexión con WhatsApp (algunas redes de empresa o universidad lo hacen).
</details>

<details>
<summary><b>«El puerto 3456 ya está en uso»</b></summary>

Seguramente ya tienes la app abierta en otra ventana (si usas el lanzador, el navegador se abrirá en ella). Si quieres otra instancia, usa otro puerto: `PORT=4000 npm start` (en PowerShell: `$env:PORT=4000; npm start`).
</details>

<details>
<summary><b>El sticker pesa demasiado o se ve con poca calidad</b></summary>

WhatsApp limita el peso del sticker. Un tramo más corto o con menos movimiento da más calidad. En **Opciones avanzadas** puedes subir el límite hasta 950 KB, aunque por encima de 500 KB puede fallar en algunos móviles.
</details>

<details>
<summary><b>¿Cómo desvinculo el ordenador?</b></summary>

Desde la app (pulsa tu nombre arriba a la derecha → **Cerrar sesión y desvincular**) o desde el móvil en **Dispositivos vinculados**. Cualquiera de las dos borra la sesión.
</details>

---

## Configuración avanzada

Variables de entorno opcionales:

| Variable | Por defecto | Para qué |
|---|---|---|
| `PORT` | `3456` | Puerto del servidor local |
| `HOST` | `127.0.0.1` | Interfaz en la que escucha. ⚠️ No la cambies salvo que sepas lo que haces: no hay contraseña y cualquiera en tu red podría enviar desde tu WhatsApp |
| `OPEN_BROWSER` | — | `1` abre el navegador al arrancar (los lanzadores ya lo hacen) |
| `NO_BROWSER` | — | `1` impide abrir el navegador |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` | Ruta a FFmpeg si no está en el `PATH` |
| `YTDLP_PATH` | `yt-dlp` | Ruta a yt-dlp si no está en el `PATH` |
| `SOUNDSTICK_DATA_DIR` | `./data` | Carpeta donde se guardan la sesión, la biblioteca y los ajustes |

<details>
<summary><b>API HTTP local</b></summary>

La interfaz usa esta API, que también puedes usar desde tus propios scripts (solo desde el mismo equipo).

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/health` | Estado de FFmpeg y de la conexión |
| `GET` | `/api/status` | Todo el estado: versión, WhatsApp, chats, ajustes y biblioteca |
| `GET` | `/api/events` | Eventos en tiempo real (SSE): `state`, `chats`, `library`, `log`, `progress` |
| `GET` · `POST` | `/api/settings` | Leer o cambiar los ajustes |
| `POST` | `/api/whatsapp/connect` | Conectar o generar el QR |
| `POST` | `/api/whatsapp/pairing-code` | Código de 8 dígitos. Cuerpo: `{ "phone": "34…" }` |
| `POST` | `/api/whatsapp/disconnect` | Desconectar sin cerrar la sesión |
| `POST` | `/api/whatsapp/logout` | Cerrar sesión y desvincular (borra `data/auth/`) |
| `POST` | `/api/whatsapp/reset` | Reiniciar la sesión |
| `POST` | `/api/whatsapp/refresh-groups` | Volver a sincronizar los grupos |
| `GET` | `/api/whatsapp/chats` | Lista de chats |
| `POST` | `/api/media/probe` | Analizar un archivo con `ffprobe` y obtener su forma de onda (multipart, campo `file`) |
| `POST` | `/api/download` | Descargar de YouTube, TikTok o Instagram. Cuerpo: `{ "url": "…", "format": "mp3" \| "mp4", "start": "0:10", "end": "0:20" }` (tiempos opcionales). Devuelve el archivo |
| `POST` | `/api/stickers/build` | Crear un sticker (multipart: `visual`, `audio` opcional, `options` en JSON) |
| `GET` | `/api/stickers` | Biblioteca |
| `GET` | `/api/stickers/:id/webp` · `/ogg` | Servir el archivo (`?download=1` para descargarlo) |
| `PATCH` · `DELETE` | `/api/stickers/:id` | Cambiar nombre, pack, autor o emoji (sin recodificar), o borrar |
| `POST` | `/api/stickers/:id/send` | Enviar. Cuerpo: `{ "target": "self" }`, un chat (`…@s.whatsapp.net`, `…@g.us`) o un número |

Las peticiones que vienen de otras webs se rechazan con `403`.
</details>

---

## Cómo funciona

Un sticker con sonido de WhatsApp son en realidad **dos archivos** (un WebP animado y un audio Opus) unidos dentro de un mensaje con un formato que las librerías actuales todavía no soportan. SoundStick fabrica ambos archivos y parchea el mensaje para que llegue con sonido a cualquier móvil.

**La explicación completa, paso a paso, está en [THEORY.es.md](THEORY.es.md)**: el formato del mensaje, el EXIF con `sound-sha256`, cómo se ajusta el peso, el parche Protobuf y la arquitectura del código.

### Desarrollo

```bash
npm install
npm test
```

Las pruebas usan una carpeta de datos temporal y nunca tocan tu `data/` ni se conectan a WhatsApp.

---

## Privacidad y seguridad

> [!IMPORTANT]
> **No queremos tus datos.** SoundStick no tiene servidores, cuentas, anuncios ni analíticas. No guardamos tu sesión de WhatsApp, tus contactos, tus mensajes, tus imágenes ni tus audios. No podemos verlos aunque quisiéramos, porque nunca nos llegan.

- **Todo es local.** Tus archivos se procesan en tu ordenador. Lo único que sale es el sticker que decides enviar, y va directamente a WhatsApp, cifrado de extremo a extremo.
- **Las únicas conexiones** que hace la app son a los servidores de WhatsApp (para vincular y enviar), a GitHub, para consultar el número de versión actual de WhatsApp Web, y a YouTube, TikTok o Instagram, solo cuando descargas un video de ahí. Nada más: hasta la tipografía va incluida, así que no hay llamadas a Google Fonts ni a ningún CDN.
- **Tu sesión se queda en `data/`.** Esa carpeta guarda las claves de tu dispositivo vinculado, tus contactos y tu biblioteca. Está excluida de Git: **no la compartas nunca**. Quien tenga esa carpeta puede usar tu WhatsApp.
- **Solo accesible desde tu equipo.** El servidor escucha en `127.0.0.1` y rechaza peticiones de otras webs (protección CSRF y contra DNS rebinding).
- Puedes desvincular el ordenador en cualquier momento desde la app o desde el móvil.

## Aviso legal

Proyecto independiente, **sin relación con WhatsApp ni con Meta**. Usa [Baileys](https://github.com/WhiskeySockets/Baileys), un cliente no oficial de WhatsApp, y un formato de mensaje no documentado que puede cambiar en cualquier momento. Usar clientes no oficiales va en contra de los términos de servicio de WhatsApp y, en casos de abuso, puede llevar a la suspensión de la cuenta. Úsalo con moderación, para uso personal, y nunca para spam o envíos masivos.

- **Tú eres responsable de lo que creas y envías.** Usa solo videos, imágenes y audios sobre los que tengas derechos o permiso, y respeta a quien recibe tus stickers.
- **La herramienta de descarga es para contenido que tengas derecho a usar** (tus propios videos, Creative Commons, dominio público…). Descargar de YouTube, TikTok o Instagram puede ir contra sus condiciones de uso; respétalas, igual que los derechos de autor.
- **Se ofrece tal cual, sin garantías.** El autor no se hace responsable de bloqueos de cuentas, pérdidas de datos ni de ningún otro problema derivado de su uso (consulta la [licencia](LICENSE)).
- «WhatsApp» es una marca de WhatsApp LLC. Se menciona solo para describir con qué es compatible esta herramienta.

## Licencia

[MIT](LICENSE)
