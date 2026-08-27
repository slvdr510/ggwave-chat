import ggwave_factory, { type GgwaveModule } from 'ggwave';

/**
 * Single coupling point to the chosen npm package (`ggwave`). If it were
 * ever worth switching to a fork (e.g. @vpalmisano/ggwave), it's enough to
 * touch this import: the rest of the app only knows this reduced interface.
 */

let modulePromise: Promise<GgwaveModule> | null = null;
let instance: number | null = null;
let sampleRate = 48000;

async function getModule(): Promise<GgwaveModule> {
  if (!modulePromise) modulePromise = ggwave_factory();
  return modulePromise;
}

/** Initializes (or reinitializes) the ggwave instance for a given sampleRate. */
export async function initGgwave(audioContextSampleRate: number): Promise<GgwaveModule> {
  const ggwave = await getModule();

  if (instance !== null && sampleRate === audioContextSampleRate) {
    return ggwave;
  }

  if (instance !== null) {
    ggwave.free(instance);
    instance = null;
  }

  const parameters = ggwave.getDefaultParameters();
  parameters.sampleRateInp = audioContextSampleRate;
  parameters.sampleRateOut = audioContextSampleRate;

  instance = ggwave.init(parameters);
  sampleRate = audioContextSampleRate;
  return ggwave;
}

function requireInstance(): number {
  if (instance === null) {
    throw new Error('ggwave is not initialized — call initGgwave() first.');
  }
  return instance;
}

/**
 * protocolId here is the plain number used throughout the app (the one that
 * lives in the protocol <select>) — but ggwave.encode() requires the real
 * embind enum object, not that number. `ProtocolId.values[id]` does the
 * conversion: it recovers the correct object from the number. Without this,
 * encode() still accepts the number (doesn't throw) but always falls back to
 * the same default protocol, regardless of which one was selected.
 */
export async function encodeText(payload: string, protocolId: number, volume = 15): Promise<Int8Array> {
  const ggwave = await getModule();
  const protocol = ggwave.ProtocolId.values[protocolId];
  if (!protocol) {
    throw new Error(`Unknown ggwave protocol: ${protocolId}`);
  }
  return ggwave.encode(requireInstance(), payload, protocol, volume);
}

export async function decodeSamples(samples: Int8Array): Promise<string | null> {
  const ggwave = await getModule();
  const result = ggwave.decode(requireInstance(), samples);
  if (!result || result.length === 0) return null;
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(result);
  } catch {
    return null;
  }
}

export async function getProtocolIds(): Promise<GgwaveModule['ProtocolId']> {
  const ggwave = await getModule();
  return ggwave.ProtocolId;
}

export async function getGgwaveModule(): Promise<GgwaveModule> {
  return getModule();
}
