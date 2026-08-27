import { getAudioContext, ensureRunning } from './audioContextSingleton';
import { isGated } from './echoGate';
import { decodeSamples, initGgwave } from '../ggwave/ggwaveClient';
import { convertTypedArray } from '../utils/typedArray';
import { parseEnvelope, type Envelope } from '../protocol/envelope';

export interface RxCallbacks {
  onText: (senderId: string, text: string) => void;
  onFileHeader: (h: Extract<Envelope, { type: 'file-header' }>) => void;
  onFileChunk: (c: Extract<Envelope, { type: 'file-chunk' }>) => void;
  /**
   * ggwave already decoded (and verified, via its own error correction)
   * something meaningful, but it doesn't match this app's T|/H|/D| framing —
   * for example, another device/app speaking plain ggwave, without our
   * envelope. Instead of silently dropping it, it's reported as raw data so
   * the UI can still show it (as a message from an "Unknown" sender), rather
   * than the user thinking the app failed to pick it up.
   */
  onRaw: (text: string) => void;
  onError?: (err: unknown) => void;
}

const WORKLET_MODULE_URL = '/pcm-capture-processor.js';

let stream: MediaStream | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let workletNode: AudioWorkletNode | null = null;
let listening = false;
let workletModuleLoaded = false;

export function isListening(): boolean {
  return listening;
}

function routeEnvelope(envelope: Envelope, callbacks: RxCallbacks): void {
  if (envelope.type === 'text') callbacks.onText(envelope.senderId, envelope.text);
  else if (envelope.type === 'file-header') callbacks.onFileHeader(envelope);
  else if (envelope.type === 'file-chunk') callbacks.onFileChunk(envelope);
}

/**
 * Requests microphone permission and sets up the continuous capture+decode
 * loop.
 *
 * Deliberately does NOT wait for the AudioContext to be "running" before
 * requesting mic permission: getUserMedia() doesn't require a user gesture
 * (the browser can show the permission prompt as soon as the page loads),
 * unlike AudioContext.resume(), which does require one due to the autoplay
 * policy. If called with no prior gesture (e.g. the auto-start on page
 * load), the permission request still goes out fine; the capture pipeline
 * ends up set up and simply processes nothing until the context actually
 * resumes (which main.ts forces on the first tap on the page).
 */
export async function startListening(callbacks: RxCallbacks): Promise<void> {
  if (listening) return;

  const ctx = getAudioContext();
  void ensureRunning(); // resume attempt in parallel, without blocking what follows
  await initGgwave(ctx.sampleRate);

  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      autoGainControl: false,
      noiseSuppression: false,
    },
  });

  if (!workletModuleLoaded) {
    await ctx.audioWorklet.addModule(WORKLET_MODULE_URL);
    workletModuleLoaded = true;
  }

  sourceNode = ctx.createMediaStreamSource(stream);
  workletNode = new AudioWorkletNode(ctx, 'pcm-capture-processor');
  // Deliberately NOT connected to ctx.destination: we don't want to monitor
  // the mic live (that would cause acoustic feedback).
  sourceNode.connect(workletNode);

  workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
    if (isGated(ctx)) return; // echo self-suppression: see echoGate.ts

    void (async () => {
      try {
        const int8Samples = convertTypedArray(ev.data, Int8Array);
        const text = await decodeSamples(int8Samples);
        if (!text) return;
        const envelope = parseEnvelope(text);
        if (envelope) routeEnvelope(envelope, callbacks);
        else callbacks.onRaw(text); // decoded fine, but not our framing — see onRaw
      } catch (err) {
        callbacks.onError?.(err);
      }
    })();
  };

  listening = true;
}

export function stopListening(): void {
  if (!listening) return;

  if (workletNode) {
    workletNode.port.onmessage = null;
    workletNode.disconnect();
    workletNode = null;
  }
  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }

  listening = false;
}
