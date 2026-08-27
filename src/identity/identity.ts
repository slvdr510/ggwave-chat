/**
 * Client identity: a name + a distinctive 6-hex hash, in the style of
 * "sergio #a1fb32". The hash is generated once, randomly, and cached in
 * localStorage, so it's stable across visits (identifies this browser, not
 * this session). The name has a random default (so the user isn't forced to
 * pick one before using the app) but is editable from the UI, and once
 * edited it's also cached.
 */

const STORAGE_KEY = 'ggwave-chat:identity';

/** Short default names, sound-themed — just a friendly starting point. */
const DEFAULT_NAMES = [
  'Echo', 'Sonar', 'Wave', 'Chime', 'Buzz', 'Whisper', 'Hum', 'Chord',
  'Pulse', 'Whistle', 'Static', 'Rhythm', 'Tone', 'Reverb', 'Bass', 'Treble',
  'Resonant', 'Harmony', 'Snap',
];

export const MAX_USERNAME_BYTES = 20;
/** 6 hex = 3 bytes. Old 8-hex discriminators cached from before don't match
 * this regex, so they regenerate themselves the first time the app loads
 * after this change — no explicit migration needed. */
const DISCRIMINATOR_RE = /^[0-9a-f]{6}$/;

export interface Identity {
  name: string;
  discriminator: string;
}

function randomDiscriminator(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(3));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomDefaultName(): string {
  return DEFAULT_NAMES[Math.floor(Math.random() * DEFAULT_NAMES.length)];
}

/**
 * '#' separates name from discriminator within the transmitted senderId, and
 * '|' is the framing's field separator (see protocol/envelope.ts) — neither
 * can appear inside the name or it breaks parsing on the other side.
 */
function sanitizeName(raw: string): string {
  const stripped = raw.replace(/[|#]/g, '_').trim();
  const bytes = new TextEncoder().encode(stripped);
  if (bytes.length <= MAX_USERNAME_BYTES) return stripped;
  return new TextDecoder().decode(bytes.slice(0, MAX_USERNAME_BYTES));
}

function loadStored(): Partial<Identity> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<Identity>) : null;
  } catch {
    return null; // localStorage unavailable (private mode, quota, etc.)
  }
}

function persist(identity: Identity): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
  } catch {
    /* if it can't be cached, the identity still works in memory for this session */
  }
}

const stored = loadStored();
let current: Identity = {
  name: stored?.name ? sanitizeName(stored.name) : randomDefaultName(),
  discriminator: stored?.discriminator && DISCRIMINATOR_RE.test(stored.discriminator)
    ? stored.discriminator
    : randomDiscriminator(),
};
persist(current); // ensures it gets cached from the first visit, not only after editing

export function getIdentity(): Readonly<Identity> {
  return current;
}

export function getSenderId(): string {
  return `${current.name} #${current.discriminator}`;
}

/** The discriminator never changes here — it's the stable "distinctive" part tied to the browser. */
export function setUsername(rawName: string): void {
  const name = sanitizeName(rawName);
  if (!name) return;
  current = { ...current, name };
  persist(current);
}
