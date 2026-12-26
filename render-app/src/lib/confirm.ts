import { translateDisplayed } from './dom-translation';

// Question du navigateur, dans la langue de l'app : la traduction à l'affichage ne voit pas ces fenêtres.

export const confirmText = (text: string) => window.confirm(translateDisplayed(text));
