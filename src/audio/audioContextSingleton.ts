/**
 * Single AudioContext, shared between TX and RX. Created lazily, only on the
 * first user gesture, to minimize the case of starting 'suspended' due to
 * browsers' autoplay policy.
 */

type StateListener = (state: AudioContextState) => void;

let ctx: AudioContext | null = null;
const listeners = new Set<StateListener>();

function notify(): void {
  if (!ctx) return;
  for (const fn of listeners) fn(ctx.state);
}

export function getAudioContext(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    ctx.onstatechange = () => notify();
    // Note here: a new AudioContext starts 'suspended' until a user gesture.
    // If no one has touched the page yet (e.g. the auto-start of "Listen" on
    // load, with no prior click), resume() can stay blocked indefinitely
    // WITHOUT firing onstatechange (it never changes state). Without this
    // immediate notify(), appState would stay stuck at 'unstarted' forever
    // and the "tap to enable audio" banner would never appear — leaving the
    // capture pipeline silently inactive (mic permission granted, but
    // processing nothing) with no warning.
    notify();
  }
  return ctx;
}

/** Must be called inside a click/tap handler (a real user gesture). */
export async function ensureRunning(): Promise<AudioContext> {
  const context = getAudioContext();
  if (context.state !== 'running') {
    await context.resume();
  }
  return context;
}

export function onAudioContextStateChange(fn: StateListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function currentAudioContextState(): AudioContextState | 'unstarted' {
  return ctx ? ctx.state : 'unstarted';
}
