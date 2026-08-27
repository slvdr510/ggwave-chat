import type { GgwaveModule } from 'ggwave';

export interface ProtocolOption {
  id: number;
  label: string;
  hint: string;
}

/**
 * Curated list (not the full ~15 enum values) to avoid overloading the UI.
 * AUDIBLE_FAST is the default: it's the fastest audible protocol, and
 * produces the same "robotic" sound that inspired this project.
 */
export function buildProtocolOptions(ggwave: GgwaveModule): ProtocolOption[] {
  // .value: the protocol's real number. ProtocolId's enum objects don't work
  // as an HTML <option>'s value (they all stringify the same way,
  // "[object Object]") — encodeText() in ggwaveClient.ts does the reverse
  // conversion (number -> real object) right before calling ggwave.encode().
  return [
    {
      id: ggwave.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST.value,
      label: 'Fast Audible',
      hint: 'Clearly audible (the "robotic" sound). Good speed/range balance.',
    },
    {
      id: ggwave.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_NORMAL.value,
      label: 'Normal Audible',
      hint: 'Slower but more robust against background noise.',
    },
    {
      id: ggwave.ProtocolId.GGWAVE_PROTOCOL_ULTRASOUND_FAST.value,
      label: 'Fast Ultrasound',
      hint: 'Nearly inaudible. Depends on the hardware speaker/mic responding above ~15kHz — may not work on every device.',
    },
  ];
}

export const DEFAULT_PROTOCOL_LABEL = 'Fast Audible';
