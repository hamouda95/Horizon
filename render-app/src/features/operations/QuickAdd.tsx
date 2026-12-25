import { useState } from 'react';
import { ModuleDrawer } from '../../components/ModuleUI';
import CategoryPicker from '../../components/CategoryPicker';
import { parseEuroCents } from '../../lib/money';
import { localToday } from '../../lib/dates';

// Ajout rapide d'une opération en quatre champs.

export type QuickEntry = {
  kind: 'income' | 'expense';
  label: string;
  amountCents: number;
  date: string;
  category: string;
};
type Props = {
  categories: { id: string; name: string; kind: string; active: boolean }[];
  suggest: (label: string, kind: 'income' | 'expense') => string | null;
  onSave: (entry: QuickEntry) => Promise<boolean>;
  onMore: (draft: Partial<QuickEntry> & { amount: string }) => void;
  onClose: () => void;
};

/** Four fields to record an operation from anywhere; the full form stays one click away. */
export default function QuickAdd({ categories, suggest, onSave, onMore, onClose }: Props) {
  const [kind, setKind] = useState<'income' | 'expense'>('expense'),
    [amount, setAmount] = useState(''),
    [label, setLabel] = useState(''),
    [category, setCategory] = useState(''),
    [date, setDate] = useState(localToday()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const options = categories.filter((c) => c.active && c.kind === kind);
  function guess() {
    if (!category && label.trim()) {
      const name = suggest(label, kind);
      if (name) setCategory(name);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const cents = parseEuroCents(amount.replace(/\s/g, '').replace(',', '.'));
    if (cents === null) return setError('Ce montant n’est pas lisible. Exemple : 12,50.');
    if (cents <= 0) return setError('Saisissez un montant supérieur à zéro.');
    if (!category) return setError('Choisissez une catégorie.');
    setBusy(true);
    const ok = await onSave({ kind, label: label.trim(), amountCents: cents, date, category });
    setBusy(false);
    if (ok) onClose();
    else setError('L’opération n’a pas été enregistrée. Vérifiez votre connexion, puis réessayez.');
  }
  return (
    <ModuleDrawer title="Ajout rapide" onClose={onClose}>
      <form className="product-form quick-add" onSubmit={submit}>
        <div className="quick-add-kind" role="group" aria-label="Sens de l’opération">
          <button
            type="button"
            className={kind === 'expense' ? 'selected' : ''}
            aria-pressed={kind === 'expense'}
            onClick={() => {
              setKind('expense');
              setCategory('');
            }}
          >
            Dépense
          </button>
          <button
            type="button"
            className={kind === 'income' ? 'selected' : ''}
            aria-pressed={kind === 'income'}
            onClick={() => {
              setKind('income');
              setCategory('');
            }}
          >
            Entrée
          </button>
        </div>
        <label>
          Montant (€)
          <input
            data-autofocus
            required
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          Libellé
          <input
            required
            maxLength={100}
            placeholder={kind === 'expense' ? 'Ex. Boulangerie, Carrefour' : 'Ex. Salaire, remboursement'}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={guess}
          />
        </label>
        <CategoryPicker
          label="Catégorie"
          required
          categories={options}
          subcategories={[]}
          allowSubcategories={false}
          value={{ categoryId: options.find((c) => c.name === category)?.id || null, subcategoryId: null }}
          onChange={(v) => setCategory(v.category)}
        />
        <label>
          Date
          <input required type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
        <button
          type="button"
          className="textbtn"
          disabled={busy}
          onClick={() => onMore({ kind, label, amount, date, category })}
        >
          Plus d’options
        </button>
      </form>
    </ModuleDrawer>
  );
}
