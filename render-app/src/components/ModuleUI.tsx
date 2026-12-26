import { displayText } from '../lib/text';
import { useDialog } from './useDialog';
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
  items: { label: string; value: string; hint?: string; note?: string; tone?: string }[];
}) {
  return (
    <div className="metric-strip">
      {items.map((i) => (
        <div className={'metric-tile ' + (i.tone || '')} key={i.label} title={i.hint}>
          <span>{displayText(i.label)}</span>
          <strong>{i.value}</strong>
          {i.note && <small>{displayText(i.note)}</small>}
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
  const { leave, props } = useDialog(onClose);
  return (
    <dialog {...props} className="module-drawer" aria-label={displayText(title)}>
      <div className="drawer-inner">
        <div className="drawer-heading">
          <h2>{displayText(title)}</h2>
          <button type="button" className="icon-button" aria-label="Fermer" onClick={leave}>
            <X size={20} />
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </div>
    </dialog>
  );
}
