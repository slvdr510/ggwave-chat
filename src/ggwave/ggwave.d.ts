declare module 'ggwave' {
  export interface GgwaveParameters {
    payloadLength: number;
    sampleRateInp: number;
    sampleRateOut: number;
    sampleRate: number;
    samplesPerFrame: number;
    soundMarkerThreshold: number;
    sampleFormatInp: number;
    sampleFormatOut: number;
    operatingMode: number;
  }

  /**
   * NOTE: each protocol is NOT a plain number — it's an embind (WASM) enum
   * instance. encode() requires receiving this object as-is; passing a
   * number (e.g. its .value) makes the binding silently fall back to the
   * default protocol for ALL protocols, without throwing an error. That's
   * why `values` exists: a map from numeric id -> real object, to be able to
   * go back and forth between "id that lives in an HTML <select>" and
   * "object ggwave actually needs".
   */
  export interface GgwaveProtocolIdEntry {
    value: number;
  }

  export interface GgwaveProtocolId {
    values: Record<number, GgwaveProtocolIdEntry>;
    GGWAVE_PROTOCOL_AUDIBLE_NORMAL: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_AUDIBLE_FAST: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_AUDIBLE_FASTEST: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_ULTRASOUND_NORMAL: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_ULTRASOUND_FAST: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_ULTRASOUND_FASTEST: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_DT_NORMAL: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_DT_FAST: GgwaveProtocolIdEntry;
    GGWAVE_PROTOCOL_DT_FASTEST: GgwaveProtocolIdEntry;
  }

  export interface GgwaveModule {
    getDefaultParameters(): GgwaveParameters;
    init(parameters: GgwaveParameters): number;
    free(instance: number): void;
    encode(instance: number, payload: string, protocol: GgwaveProtocolIdEntry, volume: number): Int8Array;
    decode(instance: number, samples: Int8Array): Int8Array | Uint8Array | null;
    ProtocolId: GgwaveProtocolId;
    GGWAVE_OPERATING_MODE_RX: number;
    GGWAVE_OPERATING_MODE_TX: number;
    GGWAVE_OPERATING_MODE_RX_AND_TX: number;
    GGWAVE_OPERATING_MODE_USE_DSS: number;
  }

  export default function ggwave_factory(): Promise<GgwaveModule>;
}
