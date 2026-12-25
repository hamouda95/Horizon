// Une erreur affichée hors de l'écran passe inaperçue, surtout au téléphone : on l'amène sous les yeux quand elle
// apparaît, sur toutes les pages, dans les fenêtres et dans les tiroirs.

const ALERT = '.error, [role="alert"]';

export function revealErrors(): () => void {
  const show = (element: Element | null | undefined) => {
    if (!element || !element.textContent?.trim()) return;
    const { top, bottom, height } = element.getBoundingClientRect();
    if (height && (top < 0 || bottom > window.innerHeight)) element.scrollIntoView({ block: 'center' });
  };
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === 'characterData') show(change.target.parentElement?.closest(ALERT));
      else
        for (const node of change.addedNodes)
          if (node instanceof Element) show(node.matches(ALERT) ? node : node.querySelector(ALERT));
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}

/** Amène un formulaire rempli par un bouton « Modifier » sous les yeux, le curseur dans son premier champ. */
export function revealForm(form: HTMLFormElement | null) {
  requestAnimationFrame(() => {
    form?.scrollIntoView({ block: 'center' });
    form?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
  });
}
