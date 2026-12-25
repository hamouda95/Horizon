import { displayText } from '../lib/text';
import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

// Éléments communs à toutes les pages : en-tête, bandeau de chiffres, onglets et panneau latéral.

export function ModuleHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="module-header">
      <div>
        <h1>{displayText(title)}</h1>
        {description && <p>{description}</p>}
      </div>
      <div className="module-actions">{actions}</div>
    </div>
  );
}
export function MetricStrip({
  items,
}: {
  items: { label: string; value: string; hint?: string; tone?: string }[];
}) {
  return (
    <div className="metric-strip">
      {items.map((i) => (
        <div className={'metric-tile ' + (i.tone || '')} key={i.label} title={i.hint}>
          <span>{displayText(i.label)}</span>
          <strong>{i.value}</strong>
        </div>
      ))}
    </div>
  );
}
export function ModuleTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="module-tabs" role="group" aria-label="Sections du module">
      {items.map((i) => (
        <button type="button" aria-pressed={value === i.id} key={i.id} onClick={() => onChange(i.id)}>
          {displayText(i.label)}
        </button>
      ))}
    </div>
  );
}
export function ModuleDrawer({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Before the page removes it: the browser then gives the keyboard back to the button that opened it.
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) {
      d.showModal();
      d.querySelector<HTMLInputElement>('[data-autofocus]')?.focus();
    }
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="module-drawer"
      aria-label={displayText(title)}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-inner" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-heading">
          <h2>{displayText(title)}</h2>
          <button type="button" className="icon-button" aria-label="Fermer" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </div>
    </dialog>
  );
}
