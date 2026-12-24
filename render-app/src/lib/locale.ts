import { uiLanguage } from './i18n';

// Format des dates et des nombres selon la langue choisie.

const localeByLanguage: Record<string, string> = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-TN' };
export function appLocale() {
  return localeByLanguage[uiLanguage()] || 'fr-FR';
}
