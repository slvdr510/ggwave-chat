/**
 * Echo self-suppression: while the own speaker is sounding (plus a guard
 * margin), RX capture ignores everything coming from the microphone.
 *
 * Measured in the AudioContext's own clock domain (currentTime), not with
 * performance.now()/Date.now(), so it doesn't accumulate drift relative to
 * the real audio playback clock.
 */

/**
 * Typical acoustic tail of a home environment (RT60 ≈ 0.3–0.6s) plus a
 * couple of latency quanta between the output and capture pipelines.
 * Adjustable if calibration is needed for a more reverberant environment.
 */
export const ECHO_GUARD_MARGIN_SECONDS = 0.35;

let gateUntil = 0;

/** Extends (never shortens) the gating window to cover this playback. */
export function armGate(
  startAt: number,
  durationSeconds: number,
  guardMarginSeconds = ECHO_GUARD_MARGIN_SECONDS,
): void {
  gateUntil = Math.max(gateUntil, startAt + durationSeconds + guardMarginSeconds);
}

export function isGated(ctx: AudioContext): boolean {
  return ctx.currentTime < gateUntil;
}

/** Tests/debug only. */
export function resetGate(): void {
  gateUntil = 0;
}
