import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useDialog } from '../components/useDialog';
import { displayText } from '../lib/text';

// Fenêtre des dialogues de l'app (opération, profil, préférences, foyer…). Fermeture, clavier
// et question avant de perdre une saisie : voir components/useDialog.ts.

export default function ModalShell({
  label,
  locked = false,
  error,
  onClose,
  children,
}: {
  label: string;
  /** Première configuration : un clic à côté ne ferme pas. */
  locked?: boolean;
  error: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { leave, props } = useDialog(onClose, { locked });
  return (
    <dialog {...props} className="overlay" aria-label={displayText(label)}>
      <div className="dialog">
        {error && (
          <div className="error" role="alert">
            {displayText(error)}
          </div>
        )}
        <button type="button" className="dialogclose" aria-label="Fermer" onClick={leave}>
          <X />
        </button>
        {children}
      </div>
    </dialog>
  );
}
