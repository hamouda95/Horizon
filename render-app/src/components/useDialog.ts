import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react';
import { confirmText } from '../lib/confirm';

// Comportement commun des fenêtres et des tiroirs : clavier retenu à l'intérieur, curseur dans le premier champ utile,
// Échap et clic à côté qui ferment, et question posée si une saisie serait perdue.

/** Chercher dans une liste n'est pas une saisie à protéger. */
const isSearch = (target: EventTarget) =>
  target instanceof Element && Boolean(target.closest('[type="search"], [role="combobox"]'));

export function useDialog(onClose: () => void, { locked = false } = {}) {
  const ref = useRef<HTMLDialogElement>(null),
    dirty = useRef(false),
    submitted = useRef(false),
    mounted = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    mounted.current = true;
    if (dialog && !dialog.open) {
      dialog.showModal();
      // Le navigateur choisirait la croix : ce que l'on tape tout de suite serait perdu.
      (dialog.querySelector<HTMLElement>('[data-autofocus]') || dialog).focus();
    }
    // Fermer avant le retrait de la page rend le clavier au bouton d'origine.
    return () => {
      mounted.current = false;
      dialog?.close();
    };
  }, []);
  function leave() {
    // Un enregistrement réussi ne laisse rien à perdre ; un message d'erreur ou un champ refusé, si.
    const failed = ref.current?.querySelector('.error, [role="alert"], [aria-invalid="true"]'),
      saved = submitted.current && !failed;
    if (dirty.current && !saved && !confirmText('Fermer sans enregistrer ? Votre saisie sera perdue.'))
      return;
    onClose();
  }
  return {
    leave,
    props: {
      ref,
      tabIndex: -1,
      onKeyDown: (e: KeyboardEvent<HTMLDialogElement>) => {
        // Une liste ouverte dans la fenêtre se ferme d'abord, sans fermer la fenêtre.
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        leave();
      },
      // Geste « retour » du téléphone.
      onCancel: (e: SyntheticEvent<HTMLDialogElement>) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        leave();
      },
      // Certains navigateurs ferment malgré un refus répété : l'app rouvre, sinon elle croirait la fenêtre affichée.
      onClose: (e: SyntheticEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget && mounted.current && !e.currentTarget.open)
          e.currentTarget.showModal();
      },
      onMouseDown: (e: MouseEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget && !locked) leave();
      },
      onInput: (e: SyntheticEvent<HTMLDialogElement>) => {
        if (isSearch(e.target)) return;
        dirty.current = true;
        submitted.current = false;
      },
      onSubmit: () => {
        submitted.current = true;
      },
      onClick: (e: MouseEvent<HTMLDialogElement>) => {
        if (e.target instanceof Element && e.target.closest('button.primary')) {
          // Un champ refusé par le navigateur n'envoie rien ; les autres formulaires de la fenêtre ne comptent pas.
          const { form } = e.target.closest<HTMLButtonElement>('button.primary')!;
          if (!form || form.checkValidity()) submitted.current = true;
        }
      },
    },
  };
}
