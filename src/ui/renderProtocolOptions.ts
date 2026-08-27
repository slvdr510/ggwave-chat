import type { ProtocolOption } from '../ggwave/protocols';

function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

/** Cards inside the protocol modal — this is where the "when to use each one" explanations live, out of the main view. */
export function renderProtocolOptions(
  container: HTMLElement,
  options: readonly ProtocolOption[],
  selectedId: number | null,
): void {
  container.innerHTML = options
    .map((opt) => {
      const selected = opt.id === selectedId;
      return `
        <button type="button" class="protocol-option${selected ? ' protocol-option--selected' : ''}" data-protocol-id="${opt.id}">
          <div class="protocol-option-label">${escapeHtml(opt.label)}${selected ? '<span class="protocol-option-check">✓ current</span>' : ''}</div>
          <div class="protocol-option-hint">${escapeHtml(opt.hint)}</div>
        </button>`;
    })
    .join('');
}
