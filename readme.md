# ggwave-chat

A mobile-first web chat that sends text messages and files as **sound** — no
Wi-Fi, Bluetooth, or network connection between the two devices required,
just their speakers and microphones.

It's built on [ggwave](https://github.com/ggerganov/ggwave), an open-source
data-over-sound library (FSK audio tones with Reed-Solomon error
correction), the same idea behind the "sound wave network config" feature
some IoT cameras use to pair over audio.

## What it does

- **Text over sound**: type a message, it gets encoded as an audio tone and
  played through your speaker; any other device running the app and
  listening decodes it back into text.
- **Continuous listening with echo self-suppression**: while the app is
  playing your own outgoing sound, it ignores its own microphone input, so
  you never see your own message show up as if someone else sent it.
- **File transfer over the same channel**: files are chunked, base64-encoded,
  and sent as a sequence of sound messages, then reassembled on the other
  side, with a live progress bar and a cancel button. Given the very low
  throughput of an audio channel, this is realistically for small files —
  the app shows a real time estimate (measured from an actual encoded
  chunk, not a theoretical formula) before you confirm sending.
- **Manual, out-of-band integrity check**: both sides compute a SHA-256 hash
  locally (of the file content and of the file name) and display it with a
  copy button. The hash never travels over the unreliable sound channel and
  is never compared automatically — you compare it with the other person
  yourself, e.g. over a text chat, for a real integrity guarantee.
- **Raw/unknown senders**: sound picked up from other ggwave-speaking
  apps/devices (not using this app's own framing) is still shown in the
  chat, attributed to "Unknown", instead of being silently dropped.
- **Selectable protocol**: pick between audible/ultrasound and
  normal/fast/fastest variants from a modal, trading off speed vs.
  robustness.
- **Per-user identity**: a name plus a short random hash (`name #a1b2c3`),
  generated once and cached in the browser, used to color-code and
  attribute messages.
- **Light/dark theme**, synced automatically with the OS/browser setting
  (no manual toggle).

## Requirements

- [Node.js](https://nodejs.org/) 18 or newer, with npm (comes bundled with
  Node).
- A browser with microphone access (Chrome, Edge, Firefox, Safari all
  work). The app needs an actual speaker and microphone doing the
  listening — Bluetooth audio devices often filter frequencies in ways that
  break the sound encoding, so built-in device speakers/mics work best.

## Running it

1. **Get the project** (clone the repo, or just have the project folder
   locally) and open a terminal in it.

2. **Install dependencies**:

   ```sh
   npm install
   ```

3. **Start the dev server**:

   ```sh
   npm run dev
   ```

   This starts Vite with HTTPS enabled (using a self-signed certificate,
   auto-generated on first run). HTTPS — or `localhost` — is required
   because browsers only allow microphone access (`getUserMedia`) from a
   secure context.

   The terminal prints a `Local` URL (e.g. `https://localhost:5173`) and a
   `Network` URL (e.g. `https://192.168.x.x:5173`). Open the `Local` one on
   the machine you're running it from, and the `Network` one from a second
   device (phone, another laptop) on the same Wi-Fi/LAN, so you have two
   independent speakers/microphones to actually test sound transfer between
   them.

   Since the certificate is self-signed, the browser will show a security
   warning the first time you open the page on each device — accept it
   ("Advanced" → "Proceed anyway", wording varies by browser) to continue.
   The app then asks for microphone permission; allow it so it can listen
   for incoming messages.

4. **Build for production** (optional, if you want to deploy a static
   build somewhere):

   ```sh
   npm run build
   ```

   This type-checks the project and outputs a static site to `dist/`, which
   you can host on any static file host — as long as it's served over
   HTTPS, for the same microphone-permission reason as above.

5. **Preview a production build locally** (optional, after `npm run
   build`):

   ```sh
   npm run preview
   ```

## Usage tips

- Turn your device's volume up — sound below a certain level won't decode
  reliably on the receiving end.
- Test in a reasonably quiet room; background noise degrades the signal.
- The two devices can't usefully transmit to each other at exactly the same
  time on the same speaker/mic pair — the channel is effectively
  half-duplex per device (while your own device is playing a sound, its own
  mic is deliberately gated off, see "echo self-suppression" above).
- For file transfers, there's no retry/acknowledgement — if a chunk is
  lost, the transfer stays incomplete and this is visible in the progress
  UI; the header is sent twice (start and end) as a cheap mitigation for a
  receiver that started listening slightly late.
