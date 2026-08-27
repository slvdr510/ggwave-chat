/**
 * Keeps the --app-height CSS variable synced with the browser's REAL visible
 * height (window.visualViewport.height), which on mobile shrinks when the
 * on-screen keyboard appears — unlike 100dvh, which in several browsers
 * doesn't reliably react to that.
 *
 * Combined with `overflow: hidden` on html/body (see style.css), this is
 * what keeps the app's header pinned at the top when the keyboard opens: the
 * .chat-app container shrinks to exactly the visible height instead of
 * ending up taller than the screen and letting the browser scroll the whole
 * page to reveal the focused input.
 */
export function lockViewportHeight(): void {
  const vv = window.visualViewport;
  if (!vv) return; // browser without the VisualViewport API: falls back to CSS's 100dvh

  const sync = () => {
    document.documentElement.style.setProperty('--app-height', `${vv.height}px`);
  };

  sync();
  vv.addEventListener('resize', sync);
  vv.addEventListener('scroll', sync);
}
