// Un message affiché hors de l'écran passe inaperçu, surtout au téléphone. Quand il répond à un geste, sur toutes les
// pages, fenêtres et tiroirs : une erreur est amenée sous les yeux ; une réussite s'affiche en bas de l'écran un moment,
// sans déplacer la page, pour ne pas perdre sa place dans une liste.

const ALERT = '.error, [role="alert"]',
  SUCCESS = '.notice, .sharing-notice';
/** Au-delà, le message vient d'un chargement et non d'une action : la page ne doit pas bouger toute seule. */
const GESTURE_MS = 60000;
/** La liste rechargée juste après l'action peut encore déplacer le message. */
const SETTLED_MS = 350;
const FLOAT_MS = 6000;
let gesture = -Infinity;

/** À appeler quand la page change : ce qui s'affiche ensuite ne répond plus au geste précédent. */
export const forgetGesture = () => (gesture = -Infinity);

const offScreen = (element: Element) => {
  const { top, bottom, height } = element.getBoundingClientRect();
  return height > 0 && (top < 0 || bottom > window.innerHeight);
};

export function revealErrors(): () => void {
  const floating = new Map<Element, number>();
  const touched = () => (gesture = performance.now());
  const reveal = (element: Element) => {
    if (!element.isConnected || !offScreen(element)) return;
    if (element.matches(ALERT)) return element.scrollIntoView({ block: 'center' });
    element.classList.add('notice-floating');
    clearTimeout(floating.get(element));
    floating.set(
      element,
      window.setTimeout(() => {
        element.classList.remove('notice-floating');
        floating.delete(element);
      }, FLOAT_MS),
    );
  };
  const show = (element: Element | null | undefined) => {
    if (performance.now() - gesture > GESTURE_MS || !element?.textContent?.trim()) return;
    reveal(element);
    setTimeout(() => reveal(element), SETTLED_MS);
  };
  const either = `${ALERT}, ${SUCCESS}`;
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === 'characterData') show(change.target.parentElement?.closest(either));
      else
        for (const node of change.addedNodes)
          if (node instanceof Element) show(node.matches(either) ? node : node.querySelector(either));
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('click', touched, true);
  document.addEventListener('submit', touched, true);
  return () => {
    observer.disconnect();
    floating.forEach((timer) => clearTimeout(timer));
    document.removeEventListener('click', touched, true);
    document.removeEventListener('submit', touched, true);
  };
}

/** Amène un formulaire rempli par un bouton « Modifier » sous les yeux, le curseur dans son premier champ. */
export function revealForm(form: HTMLFormElement | null) {
  requestAnimationFrame(() => {
    form?.scrollIntoView({ block: 'center' });
    form?.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
  });
}
