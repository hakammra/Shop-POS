import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export default function SavingOverlay({ active, label = 'Saving document…' }) {
  const panel = useRef(null);
  useEffect(() => {
    if (!active) return;
    const previousFocus = document.activeElement;
    panel.current?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, [active]);
  if (!active) return null;
  return createPortal(<div className="document-saving-backdrop" onKeyDown={(event) => {
    if (['Tab', 'Escape', 'Enter'].includes(event.key)) event.preventDefault();
    event.stopPropagation();
  }}>
    <div ref={panel} tabIndex={-1} className="document-saving-card" role="dialog" aria-modal="true" aria-label={label}>
      <span className="app-spinner saving-spinner" aria-hidden="true" />
      <strong role="status" aria-live="polite">{label}</strong>
      <p>Please wait while your changes are saved.</p>
    </div>
  </div>, document.body);
}
