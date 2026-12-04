// Accessible modal dialog: Esc closes, click on the backdrop closes, focus goes inside.
import { useEffect, useRef } from 'preact/hooks';
import { html } from '../lib.js';
import { Icon } from '../icons.js';

export function Modal({ title, subtitle, onClose, children, footer, width = 520 }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const first = ref.current?.querySelector('input, select, textarea, button.primary');
    first?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return html`<div class="modal-backdrop" onMouseDown=${(e) => e.target === e.currentTarget && onClose()}>
    <div class="modal" role="dialog" aria-modal="true" aria-label=${title} ref=${ref} style=${`max-width:${width}px`}>
      <header class="modal-head">
        <div><h2>${title}</h2>${subtitle && html`<p class="muted small">${subtitle}</p>`}</div>
        <button class="icon-btn" onClick=${onClose} aria-label="Fermer"><${Icon} name="x" size=${18} /></button>
      </header>
      <div class="modal-body">${children}</div>
      ${footer && html`<footer class="modal-foot">${footer}</footer>`}
    </div>
  </div>`;
}
