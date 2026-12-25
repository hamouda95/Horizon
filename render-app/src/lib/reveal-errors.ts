// Une erreur ou une confirmation affichée hors de l'écran passe inaperçue, surtout au téléphone : on l'amène sous les
// yeux quand elle répond à un geste, sur toutes les pages, dans les fenêtres et dans les tiroirs.

const ALERT = '.error, [role="alert"], .notice, .sharing-notice';
/** Au-delà, le message vient d'un chargement et non d'une action : la page ne doit pas bouger toute seule. */
const GESTURE_MS = 15000;
const SETTLED_MS = 350;

export function revealErrors(): () => void {
  let gesture = -Infinity;
  const touched = () => (gesture = performance.now()),
    navigated = () => (gesture = -Infinity);
  const show = (element: Element | null | undefined) => {
    if (performance.now() - gesture > GESTURE_MS || !element || !element.textContent?.trim()) return;
    bring(element);
    // La liste rechargée juste après l'action peut encore déplacer le message.
    setTimeout(() => bring(element), SETTLED_MS);
  };
  const bring = (element: Element) => {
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
  document.addEventListener('click', touched, true);
  document.addEventListener('submit', touched, true);
  window.addEventListener('hashchange', navigated);
  window.addEventListener('popstate', navigated);
  return () => {
    observer.disconnect();
    document.removeEventListener('click', touched, true);
    document.removeEventListener('submit', touched, true);
    window.removeEventListener('hashchange', navigated);
    window.removeEventListener('popstate', navigated);
  };
}

/** Amène un formulaire rempli par un bouton « Modifier » sous les yeux, le curseur dans son premier champ. */
export function revealForm(form: HTMLFormElement | null) {
  requestAnimationFrame(() => {
    form?.scrollIntoView({ block: 'center' });
    form?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
  });
}
