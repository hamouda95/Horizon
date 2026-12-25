import { errorMessage } from '../../lib/errors';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { FileUp } from 'lucide-react';
import { appCurrency } from '../../lib/currency';
import { appLocale } from '../../lib/locale';
import { displayText, plural } from '../../lib/text';
import { ruleKey } from '../classification/learning';
import { normalizeMerchant, type MerchantKnowledgeRule } from '../classification/merchant-knowledge';
import { deleteRules, loadRules, saveRules } from '../classification/rule-store';
import { decodeStatementText, parseCsvTable } from './bank-import';

// Mémoire des marques : import d'un fichier « marque, catégorie, sous-catégorie » et liste des règles retenues.
// Une marque classée de plusieurs façons dans le fichier est ambiguë : elle n'est pas mémorisée.

type MerchantTrainingRow = { merchant: string; category: string; subcategory: string };
type Category = { id: string; name: string; kind: string; active: boolean };
type Subcategory = { id: string; name: string; category_id: string; active: boolean };
const fileSize = 10 * 1024 * 1024;
const fmt = (cents: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(cents / 100);

export default function MerchantKnowledgeImport({
  householdId,
  userId,
  categories,
  subcategories,
  merchantRules,
  setMerchantRules,
  busy,
  setBusy,
  setError,
  setNotice,
}: {
  householdId: string;
  userId: string;
  categories: Category[];
  subcategories: Subcategory[];
  merchantRules: MerchantKnowledgeRule[];
  setMerchantRules: Dispatch<SetStateAction<MerchantKnowledgeRule[]>>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
}) {
  const [knowledgeRows, setKnowledgeRows] = useState<MerchantTrainingRow[]>([]),
    [knowledgeFileName, setKnowledgeFileName] = useState(''),
    [knowledgeCategoryMap, setKnowledgeCategoryMap] = useState<Record<string, string>>({});
  async function chooseKnowledgeFile(file: File | null) {
    setError('');
    setNotice('');
    setKnowledgeRows([]);
    setKnowledgeFileName('');
    setKnowledgeCategoryMap({});
    if (!file) return;
    if (file.size > fileSize) {
      setError('La base ne peut pas dépasser 10 Mo.');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Choisissez un fichier CSV avec les colonnes Marque, Catégorie et Sous-catégorie.');
      return;
    }
    try {
      const grid = parseCsvTable(decodeStatementText(await file.arrayBuffer()));
      const normalized = grid.headers.map(normalizeMerchant);
      const find = (names: string[]) => normalized.findIndex((name) => names.includes(name));
      const merchantIndex = find(['marque', 'brand', 'merchant', 'enseigne', 'commercant', 'nom marchand']);
      const categoryIndex = find(['categorie', 'category', 'categorie principale', 'main category']);
      const subcategoryIndex = find(['sous categorie', 'subcategory', 'sub category']);
      if (merchantIndex < 0 || categoryIndex < 0) throw Error('Colonnes Marque et Catégorie introuvables.');
      const rows = grid.records
        .map((row) => ({
          merchant: (row[merchantIndex] || '').trim(),
          category: (row[categoryIndex] || '').trim(),
          subcategory: subcategoryIndex < 0 ? '' : (row[subcategoryIndex] || '').trim(),
        }))
        .filter((row) => row.merchant && row.category);
      if (!rows.length) throw Error('Aucune association marque/catégorie trouvée.');
      const categoriesMap: Record<string, string> = {};
      for (const source of new Set(rows.map((row) => row.category))) {
        const exact = categories.find(
          (category) =>
            category.active &&
            category.kind === 'expense' &&
            normalizeMerchant(category.name) === normalizeMerchant(source),
        );
        if (exact) categoriesMap[source] = exact.id;
      }
      setKnowledgeRows(rows);
      setKnowledgeFileName(file.name);
      setKnowledgeCategoryMap(categoriesMap);
    } catch (e) {
      setError(errorMessage(e, 'Ce fichier de connaissance n’a pas pu être lu.'));
    }
  }
  async function importMerchantKnowledge() {
    if (!knowledgeRows.length) return;
    const groups = new Map<
      string,
      { merchant: string; rows: Array<{ categoryId: string; subcategoryId: string | null }> }
    >();
    let unmapped = 0;
    for (const row of knowledgeRows) {
      const categoryId = knowledgeCategoryMap[row.category];
      const category = categories.find(
        (item) => item.id === categoryId && item.active && item.kind === 'expense',
      );
      if (!category) {
        unmapped++;
        continue;
      }
      const key = normalizeMerchant(row.merchant);
      if (!key || key.length < 2) {
        unmapped++;
        continue;
      }
      const subcategory = row.subcategory
        ? subcategories.find(
            (item) =>
              item.active &&
              item.category_id === category.id &&
              normalizeMerchant(item.name) === normalizeMerchant(row.subcategory),
          )
        : undefined;
      const group = groups.get(key) || { merchant: row.merchant.trim(), rows: [] };
      group.rows.push({ categoryId: category.id, subcategoryId: subcategory?.id || null });
      groups.set(key, group);
    }
    const rules: MerchantKnowledgeRule[] = [];
    const rulesToClear = new Set<string>();
    let ambiguous = 0,
      existingConflict = 0;
    for (const [key, group] of groups) {
      const current = merchantRules.find(
        (rule) => rule.kind === 'expense' && rule.merchant_key === key && !rule.amount_cents,
      );
      const categoryIds = [...new Set(group.rows.map((row) => row.categoryId))];
      if (categoryIds.length !== 1) {
        ambiguous++;
        if (current) rulesToClear.add(key);
        continue;
      }
      const categoryId = categoryIds[0];
      const subcategoryIds = [
        ...new Set(group.rows.map((row) => row.subcategoryId).filter((id): id is string => Boolean(id))),
      ];
      const subcategoryId = subcategoryIds.length === 1 ? subcategoryIds[0] : null;
      if (current && current.category_id !== categoryId) {
        existingConflict++;
        rulesToClear.add(key);
        continue;
      }
      rules.push({
        merchant_key: key,
        merchant_label: group.merchant,
        kind: 'expense',
        category_id: categoryId,
        subcategory_id: subcategoryId,
        sample_count: (current?.sample_count || 0) + group.rows.length,
      });
    }
    if (!rules.length && !rulesToClear.size) {
      setNotice(
        `Aucune règle ajoutée. ${plural(ambiguous, 'marque ambiguë', 'marques ambiguës')}, ${plural(unmapped, 'catégorie', 'catégories')} à associer, ${plural(existingConflict, 'conflit avec la mémoire actuelle', 'conflits avec la mémoire actuelle')}.`,
      );
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await deleteRules(
        householdId,
        merchantRules.filter(
          (rule) => rule.kind === 'expense' && !rule.amount_cents && rulesToClear.has(rule.merchant_key),
        ),
      );
      await saveRules(householdId, userId, rules);
      setMerchantRules(await loadRules(householdId));
      setNotice(
        `${plural(rules.length, 'marque ajoutée', 'marques ajoutées')} à la mémoire; ${plural(rulesToClear.size, 'règle ambiguë retirée', 'règles ambiguës retirées')}. ${plural(ambiguous, 'ambiguïté', 'ambiguïtés')}, ${plural(unmapped, 'catégorie non associée', 'catégories non associées')}, ${plural(existingConflict, 'conflit détecté', 'conflits détectés')}.`,
      );
      setKnowledgeRows([]);
      setKnowledgeFileName('');
    } catch (e) {
      setError(errorMessage(e, 'Les règles de classement n’ont pas pu être enregistrées.'));
    } finally {
      setBusy(false);
    }
  }
  async function forgetMerchantRule(rule: MerchantKnowledgeRule) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await deleteRules(householdId, [rule]);
      setMerchantRules((rows) => rows.filter((other) => ruleKey(other) !== ruleKey(rule)));
      setNotice('Règle retirée de la mémoire du foyer.');
    } catch (e) {
      setError(errorMessage(e, 'Impossible de retirer cette règle.'));
    } finally {
      setBusy(false);
    }
  }
  const knowledgeCategories = [...new Set(knowledgeRows.map((row) => row.category))];
  return (
    <details className="card product-panel bank-knowledge">
      <summary>Mémoire des marques · {merchantRules.length}</summary>
      <p>Importez votre référentiel pour mieux classer les prochains relevés.</p>
      <label className="bank-dropzone">
        <FileUp size={20} />
        <b>{knowledgeFileName || 'Choisir une base CSV'}</b>
        <small>Marque · Catégorie · Sous-catégorie</small>
        <input
          disabled={busy}
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => void chooseKnowledgeFile(e.target.files?.[0] || null)}
        />
      </label>
      {knowledgeRows.length > 0 && (
        <>
          <div className="bank-knowledge-mappings">
            {knowledgeCategories.map((source) => (
              <label key={source}>
                {source}
                <select
                  value={knowledgeCategoryMap[source] || ''}
                  onChange={(e) =>
                    setKnowledgeCategoryMap((current) => ({ ...current, [source]: e.target.value }))
                  }
                >
                  <option value="">Ignorer</option>
                  {categories
                    .filter((category) => category.active && category.kind === 'expense')
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {displayText(category.name)}
                      </option>
                    ))}
                </select>
              </label>
            ))}
          </div>
          <small>
            {knowledgeRows.length} exemples lus. Seules les marques et catégories sont mémorisées, jamais les
            montants, dates, lieux ou noms.
          </small>
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => void importMerchantKnowledge()}
          >
            {busy ? 'Enregistrement…' : 'Ajouter à la mémoire du foyer'}
          </button>
        </>
      )}
      {merchantRules.length > 0 && (
        <div className="bank-knowledge-rules">
          {merchantRules.map((rule) => (
            <div key={ruleKey(rule)}>
              <span>
                <b>
                  {displayText(rule.merchant_label)}
                  {rule.amount_cents ? ` ≈ ${fmt(rule.amount_cents)}` : ''}
                </b>
                <small>
                  {categories.find((category) => category.id === rule.category_id)?.name || 'Catégorie'}
                  {rule.subcategory_id
                    ? ` · ${subcategories.find((item) => item.id === rule.subcategory_id)?.name || ''}`
                    : ''}{' '}
                  · {rule.sample_count} exemple{rule.sample_count === 1 ? '' : 's'}
                </small>
              </span>
              <button
                className="textbtn"
                type="button"
                disabled={busy}
                onClick={() => void forgetMerchantRule(rule)}
                aria-label={displayText(`Oublier ${rule.merchant_label}`)}
              >
                Oublier
              </button>
            </div>
          ))}
        </div>
      )}
    </details>
  );
}
