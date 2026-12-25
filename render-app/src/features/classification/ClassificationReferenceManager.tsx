import { confirmText } from '../../lib/confirm';
import { errorMessage } from '../../lib/errors';
import InfoTip from '../../components/InfoTip';
import { SortButton, ariaSort, sortRows, type SortState } from '../../components/SortHeader';
import { displayText, plural } from '../../lib/text';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { classificationReference, referenceTaxonomy } from './classification-reference';
import { alignTaxonomy } from '../categories/category-synonyms';
import { normalizeMerchant, type MerchantKnowledgeRule } from './merchant-knowledge';
import { changedIds, planRuleApplication, ruleKey, type Classified } from './learning';
import { applyRulePlan, deleteRules, loadRules as fetchRules, saveRules } from './rule-store';
import { appCurrency } from '../../lib/currency';
import { appLocale } from '../../lib/locale';
import { parseEuroCents } from '../../lib/money';
import { flowTypeLabels, type FlowType } from '../../lib/flow';
import { supabase } from '../../lib/client';

// Règles du foyer : les voir, les modifier, les supprimer et les appliquer aux opérations existantes.

type Category = { id: string; name: string; kind: string; active: boolean };
type Subcategory = { id: string; name: string; category_id: string; active: boolean };
// Same labels as the register; a loan needs a specific loan, so it cannot be a rule.
const flowOptions = (Object.entries(flowTypeLabels) as Array<[FlowType, string]>).filter(
  ([value]) => value !== 'loan',
);

const money = (cents: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(cents / 100);

/** Household categorisation rules: "label contains X → category, subcategory, nature". Rules override the general dictionary. */
export default function ClassificationReferenceManager({
  householdId,
  userId,
  categories,
  subcategories,
  rules: providedRules,
  entries,
  open = false,
  onChanged,
}: {
  householdId: string;
  userId: string;
  categories: Category[];
  subcategories: Subcategory[];
  rules?: MerchantKnowledgeRule[];
  entries?: Classified[];
  open?: boolean;
  onChanged: () => Promise<void>;
}) {
  const [phrase, setPhrase] = useState(''),
    [kind, setKind] = useState<'income' | 'expense'>('expense'),
    [category, setCategory] = useState(''),
    [subcategory, setSubcategory] = useState(''),
    [flow, setFlow] = useState<FlowType>('standard'),
    [amount, setAmount] = useState(''),
    [nextMonth, setNextMonth] = useState(false),
    [editing, setEditing] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [sort, setSort] = useState<SortState<'label' | 'kind' | 'category' | 'flow'>>({
    key: 'label',
    dir: 'asc',
  });
  const [loadedRules, setLoadedRules] = useState<MerchantKnowledgeRule[]>([]),
    [selected, setSelected] = useState(new Set<string>()),
    [filter, setFilter] = useState('');
  const loadRules = useCallback(async () => {
    if (providedRules) return;
    try {
      setLoadedRules(await fetchRules(householdId));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [householdId, providedRules]);
  useEffect(() => {
    void loadRules();
  }, [loadRules]);
  const rules = providedRules ?? loadedRules;
  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name || 'Catégorie indisponible';
  const subcategoryName = (id: string | null) =>
    id ? subcategories.find((s) => s.id === id)?.name : undefined;
  const shown = useMemo(() => {
    const q = normalizeMerchant(filter);
    return [...rules]
      .filter(
        (r) =>
          !q ||
          `${normalizeMerchant(r.merchant_label)} ${r.merchant_key} ${normalizeMerchant(categoryName(r.category_id))}`.includes(
            q,
          ),
      )
      .sort((a, b) => a.merchant_label.localeCompare(b.merchant_label, 'fr'));
  }, [rules, filter, categories]);
  const plan = useMemo(() => (entries ? planRuleApplication(entries, rules) : null), [entries, rules]);
  const pending = plan ? changedIds(plan).length : 0;
  useEffect(() => {
    const keys = new Set(rules.map(ruleKey));
    setSelected((current) => new Set([...current].filter((k) => keys.has(k))));
  }, [rules]);

  async function refresh() {
    await loadRules();
    await onChanged();
  }
  async function run(task: () => Promise<string>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await task());
      await refresh();
    } catch (e) {
      setError(errorMessage(e, 'Action impossible.'));
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setEditing(null);
    setPhrase('');
    setCategory('');
    setSubcategory('');
    setFlow('standard');
    setAmount('');
    setNextMonth(false);
  }
  function edit(r: MerchantKnowledgeRule) {
    setEditing(ruleKey(r));
    setPhrase(r.merchant_label);
    setKind(r.kind);
    setCategory(r.category_id);
    setSubcategory(r.subcategory_id || '');
    setFlow(r.flow_type || 'standard');
    setAmount(r.amount_cents ? String(r.amount_cents / 100) : '');
    setNextMonth(r.income_allocation === 'next_month');
  }
  async function install() {
    await run(async () => {
      const { error } = await supabase.rpc('ensure_classification_reference', {
        p_household_id: householdId,
        p_definitions: alignTaxonomy(referenceTaxonomy(), categories, subcategories),
      });
      if (error) throw error;
      return 'Catégories et sous-catégories du référentiel disponibles. Les opérations existantes restent à valider.';
    });
  }
  async function save() {
    const key = normalizeMerchant(phrase);
    if (key.length < 2 || key.length > 120) {
      setError(
        'Indiquez un nom ou une expression de 2 à 120 caractères (hors mots génériques comme « CB » ou « PRLV »).',
      );
      return;
    }
    const cents = amount.trim() ? parseEuroCents(amount.trim().replace(',', '.')) : null;
    if (amount.trim() && !cents) {
      setError('Saisissez un montant valide, ou laissez vide pour tous les montants.');
      return;
    }
    await run(async () => {
      const previous = editing ? rules.find((r) => ruleKey(r) === editing) : undefined;
      const next: MerchantKnowledgeRule = {
        merchant_key: key,
        merchant_label: phrase.trim(),
        kind,
        category_id: category,
        subcategory_id: subcategory || null,
        flow_type: flow,
        sample_count: previous?.sample_count || 1,
        amount_cents: cents,
        income_allocation: kind === 'income' && flow === 'standard' && nextMonth ? 'next_month' : null,
      };
      await saveRules(householdId, userId, [next]);
      // Changer l'expression, le sens ou le montant crée une autre règle : retirer celle qu'elle remplace.
      if (previous && ruleKey(previous) !== ruleKey(next)) await deleteRules(householdId, [previous]);
      reset();
      return editing
        ? 'Règle modifiée.'
        : 'Règle enregistrée pour le foyer. Elle est prioritaire sur le dictionnaire général.';
    });
  }
  async function remove(keys: string[]) {
    if (!keys.length) return;
    if (
      !confirmText(
        `Supprimer ${plural(keys.length, 'règle', 'règles')} ? Les opérations déjà classées ne changent pas.`,
      )
    )
      return;
    await run(async () => {
      await deleteRules(
        householdId,
        rules.filter((rule) => keys.includes(ruleKey(rule))),
      );
      if (editing && keys.includes(editing)) reset();
      setSelected(new Set());
      return `${plural(keys.length, 'règle supprimée', 'règles supprimées')}.`;
    });
  }
  async function removeAll() {
    if (
      !rules.length ||
      !confirmText(
        `Supprimer les ${rules.length} règles du foyer ? Les opérations déjà classées ne changent pas.`,
      )
    )
      return;
    await run(async () => {
      const { error } = await supabase
        .from('household_merchant_rules')
        .delete()
        .eq('household_id', householdId);
      if (error) throw error;
      reset();
      setSelected(new Set());
      return 'Toutes les règles du foyer ont été supprimées.';
    });
  }
  async function applyToExisting() {
    if (!plan || !pending) return;
    if (
      !confirmText(
        `Appliquer les règles à ${plural(pending, 'opération existante', 'opérations existantes')} ? Leur catégorie et leur nature seront remplacées par celles des règles. Les montants et les dates ne changent pas.`,
      )
    )
      return;
    await run(async () => {
      await applyRulePlan(householdId, plan);
      return `${plural(pending, 'opération mise à jour', 'opérations mises à jour')} selon les règles.`;
    });
  }

  const allShownSelected = shown.length > 0 && shown.every((r) => selected.has(ruleKey(r)));
  return (
    <details className="card product-panel" open={open}>
      <summary>Règles de catégorisation du foyer</summary>
      <InfoTip>
        Quand le libellé d’une opération contient l’expression d’une règle, Horizon propose sa catégorie et sa
        nature. La règle la plus précise l’emporte, et les règles du foyer passent avant le dictionnaire
        général.
      </InfoTip>
      {error && (
        <p className="error" role="alert">
          {displayText(error)}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {displayText(notice)}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="product-form rules-form"
      >
        <h3>{editing ? 'Modifier la règle' : 'Ajouter une règle'}</h3>
        <label>
          Le libellé contient
          <input
            value={phrase}
            maxLength={120}
            required
            placeholder="ex. Carrefour, EDF, Netflix"
            onChange={(e) => setPhrase(e.target.value)}
          />
        </label>
        <label>
          Type
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as 'income' | 'expense');
              setCategory('');
              setSubcategory('');
            }}
          >
            <option value="expense">Dépense</option>
            <option value="income">Revenu</option>
          </select>
        </label>
        <label>
          Catégorie
          <select
            value={category}
            required
            onChange={(e) => {
              setCategory(e.target.value);
              setSubcategory('');
            }}
          >
            <option value="">Choisir</option>
            {categories
              .filter((c) => c.active && c.kind === kind)
              .map((c) => (
                <option value={c.id} key={c.id}>
                  {displayText(c.name)}
                </option>
              ))}
          </select>
        </label>
        <label>
          Sous-catégorie
          <select value={subcategory} onChange={(e) => setSubcategory(e.target.value)}>
            <option value="">Sans sous-catégorie</option>
            {subcategories
              .filter((s) => s.active && s.category_id === category)
              .map((s) => (
                <option value={s.id} key={s.id}>
                  {displayText(s.name)}
                </option>
              ))}
          </select>
        </label>
        <label>
          Nature
          <select value={flow} onChange={(e) => setFlow(e.target.value as FlowType)}>
            {flowOptions.map(([v, l]) => (
              <option value={v} key={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Autour du montant (€)
          <input
            inputMode="decimal"
            value={amount}
            placeholder="Tous les montants"
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        {kind === 'income' && flow === 'standard' && (
          <label>
            <input type="checkbox" checked={nextMonth} onChange={(e) => setNextMonth(e.target.checked)} />{' '}
            Versé en fin de mois : compter au mois suivant
          </label>
        )}
        <button className="primary" disabled={busy}>
          {editing ? 'Enregistrer la modification' : 'Ajouter la règle'}
        </button>
        {editing && (
          <button type="button" className="secondary" disabled={busy} onClick={reset}>
            Annuler
          </button>
        )}
      </form>
      {plan && (
        <div className="selection-toolbar">
          <span>
            {pending
              ? `${plural(pending, 'opération existante ne suit', 'opérations existantes ne suivent')} pas les règles.`
              : 'Toutes les opérations suivent les règles.'}
          </span>
          {pending > 0 && (
            <button className="secondary" disabled={busy} onClick={() => void applyToExisting()}>
              Appliquer aux opérations existantes
            </button>
          )}
        </div>
      )}
      <h3>{plural(rules.length, 'règle', 'règles')}</h3>
      {rules.length > 0 && (
        <>
          <div className="selection-toolbar">
            <input
              type="search"
              className="plain-field"
              aria-label="Rechercher une règle"
              placeholder="Rechercher une règle ou une catégorie"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <label>
              <input
                type="checkbox"
                checked={allShownSelected}
                disabled={busy || !shown.length}
                onChange={(e) =>
                  setSelected((current) => {
                    const next = new Set(current);
                    for (const r of shown) e.target.checked ? next.add(ruleKey(r)) : next.delete(ruleKey(r));
                    return next;
                  })
                }
              />{' '}
              Tout sélectionner
            </label>
            {selected.size > 0 && (
              <button className="secondary" disabled={busy} onClick={() => void remove([...selected])}>
                Supprimer la sélection ({selected.size})
              </button>
            )}
            <button className="textbtn" disabled={busy} onClick={() => void removeAll()}>
              Supprimer toutes les règles
            </button>
          </div>
          <div className="module-table-scroll">
            <table className="module-table">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Sélection</span>
                  </th>
                  {(
                    [
                      ['label', 'Le libellé contient'],
                      ['kind', 'Type'],
                      ['category', 'Catégorie'],
                      ['flow', 'Nature'],
                    ] as const
                  ).map(([key, label]) => (
                    <th key={key} scope="col" aria-sort={ariaSort(sort, key)}>
                      <SortButton label={label} column={key} sort={sort} onSort={setSort} />
                    </th>
                  ))}
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortRows(shown, sort, (r, key) =>
                  key === 'label'
                    ? displayText(r.merchant_label)
                    : key === 'kind'
                      ? r.kind === 'income'
                        ? 'Revenu'
                        : 'Dépense'
                      : key === 'category'
                        ? `${categoryName(r.category_id)} ${subcategoryName(r.subcategory_id) || ''}`
                        : flowTypeLabels[r.flow_type || 'standard'],
                ).map((r) => {
                  const k = ruleKey(r),
                    sub = subcategoryName(r.subcategory_id);
                  return (
                    <tr key={k}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={displayText(`Sélectionner ${r.merchant_label}`)}
                          checked={selected.has(k)}
                          disabled={busy}
                          onChange={(e) =>
                            setSelected((current) => {
                              const next = new Set(current);
                              e.target.checked ? next.add(k) : next.delete(k);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td>
                        {displayText(r.merchant_label)}
                        {r.amount_cents ? ` ≈ ${money(r.amount_cents)}` : ''}
                      </td>
                      <td>{r.kind === 'income' ? 'Revenu' : 'Dépense'}</td>
                      <td>
                        {displayText(categoryName(r.category_id))}
                        {sub ? ` / ${displayText(sub)}` : ''}
                      </td>
                      <td>
                        {flowTypeLabels[r.flow_type || 'standard']}
                        {r.income_allocation === 'next_month' && (
                          <>
                            {' · '}
                            <span>Mois suivant</span>
                          </>
                        )}
                      </td>
                      <td>
                        <button className="textbtn" disabled={busy} onClick={() => edit(r)}>
                          Modifier
                        </button>
                        <button className="textbtn" disabled={busy} onClick={() => void remove([k])}>
                          Supprimer
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <button className="secondary" disabled={busy} onClick={() => void install()}>
        Compléter les catégories du référentiel
      </button>
      <details>
        <summary>Voir le dictionnaire général</summary>
        <div className="reference-table">
          {classificationReference.map((r) => (
            <p key={r.key}>
              <b>
                {r.kind === 'income' ? 'Revenu' : 'Dépense'} · {displayText(r.category)} /{' '}
                {displayText(r.subcategory)}
              </b>
              <br />
              {r.terms.join(', ')}
            </p>
          ))}
        </div>
      </details>
    </details>
  );
}
