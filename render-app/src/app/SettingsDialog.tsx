import { errorMessage } from '../lib/errors';
import { displayText } from '../lib/text';
import { useState } from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { supabase } from '../lib/client';
import { mainCurrencies } from '../lib/currency';

// Préférences du compte (thème, langue) et devise principale du foyer, réservée au propriétaire.

export type ThemePreference = 'light' | 'dark' | 'system';
export type LanguagePreference = 'fr' | 'en' | 'ar';
const languages: { id: LanguagePreference; label: string; native: string; dir: 'ltr' | 'rtl' }[] = [
  { id: 'fr', label: 'Français', native: 'Français', dir: 'ltr' },
  { id: 'en', label: 'Anglais', native: 'English', dir: 'ltr' },
  { id: 'ar', label: 'Arabe (Tunisie)', native: 'العربية · تونس', dir: 'rtl' },
];
export const isLanguagePreference = (value: unknown): value is LanguagePreference =>
  languages.some((l) => l.id === value);
type HouseholdCurrency = { id: string; currency: string; owner: boolean };
export default function SettingsDialog({
  initialTheme,
  initialLanguage,
  initialMultiCurrency = false,
  household,
  onApply,
}: {
  initialTheme: ThemePreference;
  initialLanguage: LanguagePreference;
  initialMultiCurrency?: boolean;
  household?: HouseholdCurrency | null;
  onApply: (
    theme: ThemePreference,
    language: LanguagePreference,
    multiCurrency: boolean,
    currencyChanged: boolean,
  ) => void;
}) {
  const [theme, setTheme] = useState<ThemePreference>(initialTheme),
    [language, setLanguage] = useState<LanguagePreference>(initialLanguage),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [multiCurrency, setMultiCurrency] = useState(initialMultiCurrency),
    [currency, setCurrency] = useState(household?.currency || 'EUR'),
    [relabel, setRelabel] = useState(true);
  const currencyChanged = Boolean(household) && currency !== household!.currency;
  async function saveCurrency() {
    if (!household || !currencyChanged) return;
    const { error: rpcError } = await supabase.rpc('set_household_currency', {
      p_household_id: household.id,
      p_currency: currency,
      p_relabel: relabel,
    });
    if (rpcError)
      throw Error(
        /set_household_currency|schema cache|function/i.test(rpcError.message)
          ? 'Le changement de devise sera disponible après la prochaine mise à jour du serveur.'
          : errorMessage(rpcError),
      );
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await saveCurrency();
      const { error: saveError } = await supabase.auth.updateUser({
        data: { theme_preference: theme, language_preference: language, multi_currency: multiCurrency },
      });
      if (saveError) throw saveError;
      try {
        localStorage.setItem('horizon.preferences', JSON.stringify({ theme, language }));
      } catch {
        /* les préférences du compte restent enregistrées */
      }
      onApply(theme, language, multiCurrency, currencyChanged);
    } catch (caught) {
      setError(errorMessage(caught, 'Impossible d’enregistrer vos préférences.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save}>
      <span className="overline">Votre espace</span>
      <h2>Préférences</h2>
      <p>Adaptez Horizon à vos habitudes. Vos choix sont enregistrés sur votre compte.</p>
      <fieldset className="settings-fieldset">
        <legend>Apparence</legend>
        <div className="theme-options">
          {(
            [
              { id: 'light', label: 'Clair', Icon: Sun },
              { id: 'dark', label: 'Sombre', Icon: Moon },
              { id: 'system', label: 'Système', Icon: Monitor },
            ] as const
          ).map((option) => (
            <button
              type="button"
              key={option.id}
              className={'theme-option ' + (theme === option.id ? 'selected' : '')}
              aria-pressed={theme === option.id}
              onClick={() => setTheme(option.id)}
            >
              <option.Icon size={18} />
              <span>{displayText(option.label)}</span>
              {theme === option.id && <Check size={14} />}
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        Langue préférée
        <select value={language} onChange={(event) => setLanguage(event.target.value as LanguagePreference)}>
          {languages.map((item) => (
            <option key={item.id} value={item.id}>
              {displayText(item.label)} · {item.native}
            </option>
          ))}
        </select>
      </label>
      <p className="field-help">
        La langue s’applique à l’interface et aux formats de date et de nombre. Vos libellés d’opérations
        restent tels quels.
      </p>
      <fieldset className="settings-fieldset">
        <legend>Devise</legend>
        <label>
          Devise principale du foyer
          <select
            value={currency}
            disabled={!household?.owner}
            onChange={(event) => setCurrency(event.target.value)}
          >
            {mainCurrencies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} · {displayText(c.label)}
              </option>
            ))}
          </select>
        </label>
        {!household?.owner && (
          <p className="field-help">Seul le titulaire du foyer peut changer sa devise.</p>
        )}
        {currencyChanged && (
          <>
            <p className="field-help">
              Les montants ne sont pas convertis : un budget de 500 reste 500 dans la nouvelle devise.
            </p>
            <label className="checkline">
              <input
                type="checkbox"
                checked={relabel}
                onChange={(event) => setRelabel(event.target.checked)}
              />{' '}
              Passer aussi dans cette devise les comptes et opérations enregistrés en {household!.currency}
            </label>
          </>
        )}
        <label className="checkline">
          <input
            type="checkbox"
            checked={multiCurrency}
            onChange={(event) => setMultiCurrency(event.target.checked)}
          />{' '}
          Multidevise : choisir la devise de chaque compte
        </label>
        <p className="field-help">
          Les comptes dans une autre devise s’ajoutent à vos avoirs, avec un total par devise. Le budget et
          les opérations restent dans la devise principale.
        </p>
      </fieldset>
      {error && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      <button className="primary wide" disabled={busy}>
        {busy ? 'Enregistrement…' : 'Enregistrer mes préférences'}
      </button>
    </form>
  );
}
