import { shortDate } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import InfoTip from '../../components/InfoTip';
import { appCurrency } from '../../lib/currency';
import { useMemo, useState } from 'react';
import { appLocale } from '../../lib/locale';
import { displayText, plural } from '../../lib/text';
import { flowTypeLabels, type FlowType } from '../../lib/flow';
import type { Entry } from '../../hooks/household-data';
import { aiCandidates } from './ai-suggestions';
import { suggestLocally, type LocalSuggestion } from './local-suggestions';
import { groupUpdates, outdatedRules, rulesFromCorrections, type Classified } from './learning';
import { applyRulePlan, deleteRules, loadRules, saveRules } from './rule-store';

// Suggestions pour les opérations encore à classer. Rien n'est appliqué sans validation.

type Category = { id: string; name: string; kind: string; active: boolean };
type Subcategory = { id: string; name: string; category_id: string; active: boolean };
const confidenceLabels = { high: 'Sûre', medium: 'Probable', low: 'Incertaine' } as const;
const sourceLabels = { rule: 'Vos règles', dictionary: 'Dictionnaire', learned: 'Apprentissage' } as const;

/** Suggests categories for unclassified operations, computed in the browser: household rules, dictionary, then a model learned from the household's history. Free and offline. */
export default function AiCategorizationPanel({
  householdId,
  userId,
  categories,
  subcategories,
  entries,
  onChanged,
}: {
  householdId: string;
  userId: string;
  categories: Category[];
  subcategories: Subcategory[];
  entries: Entry[];
  onChanged: () => Promise<void>;
}) {
  const candidates = useMemo(
    () => aiCandidates(entries, categories, Number.POSITIVE_INFINITY),
    [entries, categories],
  );
  const [suggestions, setSuggestions] = useState<LocalSuggestion[]>([]),
    [selected, setSelected] = useState(new Set<string>()),
    [learn, setLearn] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const name = (id: string | null | undefined) =>
    categories.find((c) => c.id === id)?.name || subcategories.find((s) => s.id === id)?.name || '';
  const money = (cents: number) =>
    new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(cents / 100);

  async function suggest() {
    if (busy || !candidates.length) return;
    setBusy(true);
    setError('');
    setNotice('');
    setSuggestions([]);
    try {
      const found = suggestLocally(candidates, {
        categories,
        subcategories,
        rules: await loadRules(householdId),
        history: entries,
      });
      // Only suggestions that change something are worth reviewing.
      const useful = found.filter((s) => {
        const e = byId.get(s.entryId);
        return (
          e &&
          (s.categoryId !== e.categoryId ||
            s.flowType !== e.flowType ||
            (s.subcategoryId && s.subcategoryId !== e.subcategoryId))
        );
      });
      setSuggestions(useful);
      setSelected(new Set(useful.filter((s) => s.confidence === 'high').map((s) => s.entryId)));
      const unresolved = candidates.length - found.length;
      setNotice(
        useful.length
          ? `${plural(useful.length, 'proposition', 'propositions')}${unresolved ? ` · ${plural(unresolved, 'opération reste', 'opérations restent')} à classer à la main` : ''}.`
          : 'Aucune nouvelle catégorie à proposer : classez ces opérations à la main, Horizon apprendra de vos choix.',
      );
    } catch (e) {
      setError(errorMessage(e, 'Suggestions impossibles pour le moment.'));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    const accepted = suggestions.filter((s) => selected.has(s.entryId));
    if (busy || !accepted.length) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const decided = accepted.flatMap((s): Classified[] => {
        const entry = byId.get(s.entryId);
        return entry
          ? [
              {
                ...entry,
                categoryId: s.categoryId,
                subcategoryId:
                  s.subcategoryId ?? (s.categoryId === entry.categoryId ? entry.subcategoryId : null),
                flowType: s.flowType,
                incomeAllocation: s.flowType === 'standard' ? entry.incomeAllocation : 'calendar',
              },
            ]
          : [];
      });
      await applyRulePlan(householdId, {
        matched: decided.length,
        changes: groupUpdates(
          decided.map((e) => ({
            id: e.id,
            patch: {
              category_id: e.categoryId,
              subcategory_id: e.subcategoryId,
              flow_type: e.flowType,
              income_allocation: e.incomeAllocation,
            },
          })),
        ),
      });
      let learned = 0;
      if (learn) {
        try {
          const known = await loadRules(householdId),
            rules = rulesFromCorrections(decided, known, entries);
          await deleteRules(householdId, outdatedRules(decided, rules, known));
          await saveRules(householdId, userId, rules);
          learned = rules.length;
        } catch {
          setError('Catégories appliquées, mais les règles n’ont pas pu être mémorisées.');
        }
      }
      setSuggestions((current) => current.filter((s) => !selected.has(s.entryId)));
      setSelected(new Set());
      setNotice(
        `${plural(accepted.length, 'opération reclassée', 'opérations reclassées')}.${learned ? ` ${plural(learned, 'règle mémorisée', 'règles mémorisées')} pour les prochains imports.` : ''}`,
      );
      await onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Application impossible.'));
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  const allSelected = suggestions.length > 0 && suggestions.every((s) => selected.has(s.entryId));
  return (
    <section className="card product-panel ai-categorization">
      <div className="sectionhead">
        <h2>Suggestions automatiques</h2>
      </div>
      <InfoTip>
        Pour les opérations encore à classer, Horizon combine vos règles, son dictionnaire de commerçants et
        ce qu’il apprend de vos opérations déjà classées. Tout est calculé sur votre appareil, gratuitement.
        Vous choisissez ce qui est appliqué.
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
      <div className="selection-toolbar">
        <span>
          {candidates.length
            ? plural(candidates.length, 'opération à classer', 'opérations à classer')
            : 'Aucune opération à classer.'}
        </span>
        <button className="secondary" disabled={busy || !candidates.length} onClick={() => void suggest()}>
          {busy ? 'Analyse…' : 'Proposer des catégories'}
        </button>
      </div>
      {suggestions.length > 0 && (
        <>
          <div className="selection-toolbar">
            <label>
              <input
                type="checkbox"
                checked={allSelected}
                disabled={busy}
                onChange={(e) =>
                  setSelected(e.target.checked ? new Set(suggestions.map((s) => s.entryId)) : new Set())
                }
              />{' '}
              Tout sélectionner
            </label>
            <label>
              <input
                type="checkbox"
                checked={learn}
                disabled={busy}
                onChange={(e) => setLearn(e.target.checked)}
              />{' '}
              Mémoriser comme règles
            </label>
            <button className="primary" disabled={busy || !selected.size} onClick={() => void apply()}>
              Appliquer la sélection ({selected.size})
            </button>
            <button
              className="textbtn"
              disabled={busy}
              onClick={() => {
                setSuggestions([]);
                setSelected(new Set());
              }}
            >
              Ignorer
            </button>
          </div>
          <div className="module-table-scroll">
            <table className="module-table">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Sélection</span>
                  </th>
                  <th scope="col">Opération</th>
                  <th scope="col">Actuellement</th>
                  <th scope="col">Proposition</th>
                  <th scope="col">Source</th>
                  <th scope="col">Confiance</th>
                </tr>
              </thead>
              <tbody>
                {suggestions.map((s) => {
                  const e = byId.get(s.entryId);
                  if (!e) return null;
                  return (
                    <tr key={s.entryId}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={displayText(`Appliquer la proposition pour ${e.label}`)}
                          checked={selected.has(s.entryId)}
                          disabled={busy}
                          onChange={(ev) =>
                            setSelected((current) => {
                              const next = new Set(current);
                              ev.target.checked ? next.add(s.entryId) : next.delete(s.entryId);
                              return next;
                            })
                          }
                        />
                      </td>
                      <td>
                        <b>{displayText(e.label)}</b>
                        <br />
                        <small>
                          {shortDate(e.date)} · {e.kind === 'income' ? '+' : '−'}
                          {money(e.amount)}
                        </small>
                      </td>
                      <td>
                        {displayText(e.category)}
                        <br />
                        <small>{flowTypeLabels[e.flowType as FlowType]}</small>
                      </td>
                      <td>
                        {displayText(name(s.categoryId))}
                        {s.subcategoryId ? ` / ${displayText(name(s.subcategoryId))}` : ''}
                        <br />
                        <small>
                          {flowTypeLabels[s.flowType]}
                          {s.reason ? ` · ${displayText(s.reason)}` : ''}
                        </small>
                      </td>
                      <td>{sourceLabels[s.source]}</td>
                      <td>{confidenceLabels[s.confidence]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
