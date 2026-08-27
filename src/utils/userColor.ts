/**
 * Deterministic color for a sender, derived from the discriminator (the hex
 * code after '#' in "name#a1b2c3d4" — see identity/identity.ts). Same
 * identity always gets the same color, and different identities are spread
 * across the hue wheel, same idea as how Discord/Slack color usernames.
 */
export function colorForSenderId(senderId: string): string {
  const discriminator = senderId.split('#')[1] ?? senderId;

  // String-to-32-bit-integer hash — we don't assume discriminator is purely
  // hex, so this keeps working if the format ever changes.
  let hash = 0;
  for (let i = 0; i < discriminator.length; i++) {
    hash = (hash * 31 + discriminator.charCodeAt(i)) | 0;
  }

  const hue = Math.abs(hash) % 360;

  // All bubble backgrounds are now "surface" colors (gray in light theme,
  // dark in dark theme) except bubble-out in dark theme, which is still
  // blue — but a dark background all the same, so it also wants light text.
  // In short: the ONLY factor deciding whether text should be light or dark
  // is the system theme (see style.css), no longer the message direction or
  // whether it's in an error state.
  const isDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  return isDark ? `hsl(${hue} 70% 70%)` : `hsl(${hue} 55% 38%)`;
}
