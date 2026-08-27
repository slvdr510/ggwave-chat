import type { AppState } from '../state/appState';

function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

type BannerState = Pick<AppState, 'micPermission' | 'audioContextState' | 'lastDecodeError'>;

export function renderStatusBanner(container: HTMLElement, state: BannerState): void {
  const banners: string[] = [];

  if (state.micPermission === 'denied') {
    banners.push(
      `<div class="banner banner-error">Microphone permission denied — can't listen. <button type="button" id="retry-mic-btn">Retry</button></div>`,
    );
  }

  // No banner for audioContextState === 'suspended' on purpose: it's the
  // normal state as soon as the page loads (autoplay policy), and it
  // resolves on its own with the first tap anywhere (see the global
  // pointerdown listener in main.ts) — almost always before the user gets to
  // do anything. A permanent banner for that caused more confusion ("why is
  // this here?") than actual usefulness.

  if (state.lastDecodeError) {
    banners.push(
      `<div class="banner banner-error">Audio decoding error: ${escapeHtml(state.lastDecodeError)}</div>`,
    );
  }

  container.innerHTML = banners.join('');
}
