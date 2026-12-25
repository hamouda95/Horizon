import { X } from 'lucide-react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { displayText } from '../lib/text';

// Fenêtre des dialogues de l'app (opération, profil, préférences, foyer…). Le navigateur garde le clavier à
// l'intérieur ; Échap et le clic à côté ferment, après confirmation si quelque chose a été saisi.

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
  const ref = useRef<HTMLDialogElement>(null),
    dirty = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // Fermer avant le retrait de la page rend le clavier au bouton d'origine.
    return () => dialog?.close();
  }, []);
  function leave() {
    if (dirty.current && !window.confirm(displayText('Fermer sans enregistrer ? Votre saisie sera perdue.')))
      return;
    onClose();
  }
  return (
    <dialog
      ref={ref}
      className="overlay"
      aria-label={displayText(label)}
      onCancel={(e) => {
        // Un champ ou un sélecteur de fichier peut aussi émettre « cancel ».
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        leave();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !locked) leave();
      }}
      onInput={() => (dirty.current = true)}
    >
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
