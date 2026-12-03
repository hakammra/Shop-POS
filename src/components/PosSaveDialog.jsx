import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export default function PosSaveDialog({ open, saving, children }) {
  const panel = useRef(null);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;
    panel.current?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, [open]);

  if (!open) return null;

  return createPortal(<div className={`document-saving-backdrop pos-save-dialog-backdrop ${saving ? 'is-saving' : 'is-saved'}`}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (saving && ['Tab', 'Escape', 'Enter'].includes(event.key)) event.preventDefault();
      if (!saving && event.key === 'Tab') {
        const buttons = [...panel.current.querySelectorAll('button:not(:disabled)')];
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
          event.preventDefault(); last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first?.focus();
        }
      }
    }}>
    <div ref={panel} tabIndex={-1} className="pos-save-dialog-card" role="dialog" aria-modal="true"
      aria-label={saving ? 'Saving document…' : 'Document saved'} aria-busy={saving}>
      <div className="pos-save-dialog-loading" aria-hidden={!saving} inert={!saving}>
        <span className="app-spinner saving-spinner" aria-hidden="true" />
        <strong role="status" aria-live="polite">Saving document…</strong>
        <p>Please wait while your changes are saved.</p>
      </div>
      <div className="pos-save-dialog-result" aria-hidden={saving} inert={saving}>
        {children}
      </div>
    </div>
  </div>, document.body);
}
