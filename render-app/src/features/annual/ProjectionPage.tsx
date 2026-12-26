import { errorMessage } from '../../lib/errors';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { supabase } from '../../lib/client';
import type { Json } from '../../lib/database.types';
import { appCurrency } from '../../lib/currency';
import { appLocale } from '../../lib/locale';
import { displayText } from '../../lib/text';
import { ModuleHeader, MetricStrip, ModuleDrawer } from '../../components/ModuleUI';
import { lineYear, type BudgetLine } from './annual-budget';
import {
  childStages,
  initialParameters,
  project,
  projectionFields,
  readParameters,
  type ProjectionParameters,
  type ProjectionYear,
} from './projection';

// Page « Projet long terme » : compare achat et location année par année. Une estimation, pas un conseil financier.

const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), {
    style: 'currency',
    currency: appCurrency(),
    maximumFractionDigits: 0,
  }).format(n);
const compact = (n: number) =>
  new Intl.NumberFormat(appLocale(), { notation: 'compact', maximumFractionDigits: 0 }).format(n);
const groups = [...new Set(projectionFields.map((f) => f.group))];
const toText = (value: number, unit: string) =>
  String(unit === 'percent' ? Math.round(value * 10000) / 100 : value);
const series = [
  { key: 'loan', label: 'Achat avec crédit', color: '#315e4d' },
  { key: 'cash', label: 'Achat sans crédit', color: '#c47f4e' },
  { key: 'renting', label: 'Rester locataire', color: '#6b86a8' },
] as const;
const valueOf = (y: ProjectionYear, key: (typeof series)[number]['key']) =>
  key === 'loan' ? y.loan.wealth : key === 'cash' ? y.cash.wealth : y.renting;

function WealthChart({ years }: { years: ProjectionYear[] }) {
  // On a phone the drawing is shrunk by half: a narrower one keeps its texts readable.
  const narrow = window.innerWidth <= 650,
    width = narrow ? 420 : 760,
    height = 260,
    left = 58,
    bottom = 30,
    values = years.flatMap((y) => series.map((s) => valueOf(y, s.key))),
    top = Math.max(1, ...values),
    low = Math.min(0, ...values);
  const x = (i: number) => left + (i * (width - left - 12)) / Math.max(1, years.length - 1),
    y = (v: number) => 12 + ((top - v) * (height - bottom - 12)) / (top - low);
  return (
    <figure className="projection-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Patrimoine estimé selon chaque choix">
        {Array.from({ length: 5 }, (_, i) => low + ((top - low) * i) / 4).map((v) => (
          <g key={v}>
            <line x1={left} x2={width - 12} y1={y(v)} y2={y(v)} className="projection-grid" />
            <text x={left - 8} y={y(v) + 4} textAnchor="end">
              {compact(v)}
            </text>
          </g>
        ))}
        {years.map(
          (r, i) =>
            i % Math.ceil(years.length / (narrow ? 4 : 8)) === 0 && (
              <text key={r.year} x={x(i)} y={height - 6} textAnchor="middle">
                {r.year}
              </text>
            ),
        )}
        {series.map((s) => (
          <polyline
            key={s.key}
            fill="none"
            stroke={s.color}
            strokeWidth={2.5}
            strokeDasharray={s.key === 'renting' ? '6 5' : undefined}
            points={years.map((r, i) => `${x(i)},${y(valueOf(r, s.key))}`).join(' ')}
          />
        ))}
      </svg>
      <figcaption>
        {series.map((s) => (
          <span key={s.key}>
            <i style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export default function ProjectionPage({
  householdId,
  refreshVersion,
}: {
  householdId: string;
  refreshVersion: number;
}) {
  const [saved, setSaved] = useState<ProjectionParameters | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [form, setForm] = useState<Record<string, string> | null>(null);
  const [plan, setPlan] = useState<BudgetLine[]>([]);
  const sequence = useRef(0);
  useEffect(() => {
    const version = ++sequence.current;
    void (async () => {
      const [{ data, error: failure }, lines] = await Promise.all([
        supabase
          .from('household_projections')
          .select('parameters')
          .eq('household_id', householdId)
          .maybeSingle(),
        supabase.from('household_budget_lines').select('*').eq('household_id', householdId).limit(500),
      ]);
      if (version !== sequence.current) return;
      if (failure) setError(errorMessage(failure));
      else {
        setSaved(data ? readParameters(data.parameters) : null);
        setPlan((lines.data || []) as BudgetLine[]);
        setError('');
      }
      setLoading(false);
    })();
    return () => {
      sequence.current++;
    };
  }, [householdId, refreshVersion]);
  const parameters = saved || initialParameters(),
    result = useMemo(() => project(parameters), [saved]);
  const last = result.years[result.years.length - 1],
    after = displayText('Après') + ' ' + last.year;
  const open = () => {
    setError('');
    setForm({
      ...Object.fromEntries(projectionFields.map((f) => [f.key, toText(parameters[f.key], f.unit)])),
      ...Object.fromEntries(
        childStages.map((s) => ['child:' + s.key, String(parameters.child_costs[s.key])]),
      ),
    });
  };
  const read = (key: string) => Number((form?.[key] || '0').replace(',', '.').replace(/\s/g, ''));
  const planTotal =
    plan.filter((l) => l.year === read('start_year')).reduce((n, l) => n + lineYear(l), 0) / 100;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    if (Object.keys(form).some((k) => !Number.isFinite(read(k)) || read(k) < 0)) {
      setError('Chaque hypothèse doit être un nombre positif.');
      return;
    }
    const next = readParameters({
      ...Object.fromEntries(
        projectionFields.map((f) => [f.key, f.unit === 'percent' ? read(f.key) / 100 : read(f.key)]),
      ),
      child_costs: Object.fromEntries(childStages.map((s) => [s.key, read('child:' + s.key)])),
    });
    setBusy(true);
    setError('');
    const { error: failure } = await supabase.from('household_projections').upsert({
      household_id: householdId,
      parameters: next as unknown as Json,
      updated_at: new Date().toISOString(),
    });
    if (failure) setError(errorMessage(failure));
    else {
      setSaved(next);
      setForm(null);
      setNotice('Hypothèses enregistrées.');
    }
    setBusy(false);
  }
  const compare: [string, string, string, string][] = [
    [
      'Année d’achat possible',
      result.loan.buyYear ? String(result.loan.buyYear) : after,
      result.cash.buyYear ? String(result.cash.buyYear) : after,
      '—',
    ],
    [
      'Prix, frais compris',
      result.loan.buyYear ? money(result.loan.price) : '—',
      result.cash.buyYear ? money(result.cash.price) : '—',
      '—',
    ],
    ['Emprunt', money(result.loan.borrowed), '—', '—'],
    ['Mensualité, assurance comprise', money(result.loan.payment), '—', '—'],
    ['Intérêts et assurance, au total', money(result.loan.interest), '—', '—'],
    ['Loyers payés', money(result.loan.rentPaid), money(result.cash.rentPaid), money(result.rentPaid)],
    [
      'Patrimoine à la fin, dette déduite',
      money(last.loan.wealth),
      money(last.cash.wealth),
      money(last.renting),
    ],
  ];
  return (
    <div className="module-page projection-page">
      <ModuleHeader
        title="Projet long terme"
        actions={
          <button className="primary" disabled={loading} onClick={open}>
            Modifier les hypothèses
          </button>
        }
      />
      {error && !form && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          {displayText(notice)}
        </div>
      )}
      {loading ? (
        <div className="card" role="status">
          Chargement de la page…
        </div>
      ) : !saved ? (
        <div className="card taxonomy-empty">
          Renseignez vos hypothèses pour comparer l’achat et la location.
        </div>
      ) : (
        <>
          <MetricStrip
            items={[
              { label: 'Épargne possible la première année, par mois', value: money(result.monthlySaving) },
              {
                label: 'Achat possible avec crédit',
                value: result.loan.buyYear ? String(result.loan.buyYear) : after,
              },
              { label: 'Mensualité, assurance comprise', value: money(result.loan.payment) },
              { label: 'Patrimoine à la fin, avec crédit', value: money(last.loan.wealth) },
            ]}
          />
          <p className="field-help">
            Estimation à partir de vos hypothèses, en euros de chaque année. Ce n’est ni une prévision
            certaine, ni un conseil financier.
          </p>
          <div className="card data-panel">
            <WealthChart years={result.years} />
          </div>
          <div className="card data-panel">
            <div className="module-table-scroll">
              <table className="module-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">Indicateur</span>
                    </th>
                    {series.map((s) => (
                      <th key={s.key} scope="col">
                        {s.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {compare.map(([label, ...cells]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {cells.map((c, i) => (
                        <td key={i}>{c}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card data-panel">
            <div className="module-table-scroll">
              <table className="module-table">
                <thead>
                  <tr>
                    {[
                      'Année',
                      'Vos âges',
                      'Événements',
                      'Épargne avec crédit',
                      'Dette restante',
                      'Patrimoine avec crédit',
                      'Patrimoine sans crédit',
                      'Patrimoine locataire',
                    ].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.years.map((y) => (
                    <tr key={y.year}>
                      <th scope="row">{y.year}</th>
                      <td>{y.partnerAge === null ? y.age : `${y.age} / ${y.partnerAge}`}</td>
                      <td className="annual-note">
                        {y.events.map((e) => (
                          <span key={e} className="flow-tag">
                            {e}
                          </span>
                        ))}
                      </td>
                      <td className={y.loan.savings < 0 ? 'negative' : ''}>{money(y.loan.savings)}</td>
                      <td>{money(y.loan.debt)}</td>
                      <td>{money(y.loan.wealth)}</td>
                      <td>{money(y.cash.wealth)}</td>
                      <td>{money(y.renting)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      {form && (
        <ModuleDrawer title="Modifier les hypothèses" onClose={() => setForm(null)}>
          <form className="entry-form projection-form" onSubmit={(e) => void save(e)}>
            {error && (
              <div className="error" role="alert">
                {displayText(error)}
              </div>
            )}
            {groups.map((group) => (
              <fieldset key={group}>
                <legend>{group}</legend>
                <div className="formgrid">
                  {projectionFields
                    .filter((f) => f.group === group)
                    .map((f) => (
                      <label key={f.key}>
                        <span>
                          {f.label}
                          {f.unit === 'percent' && <span data-i18n-skip> (%)</span>}
                        </span>
                        <input
                          inputMode="decimal"
                          value={form[f.key]}
                          onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                        />
                      </label>
                    ))}
                </div>
                {group === 'Dépenses' && planTotal > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      setForm({
                        ...form,
                        living_costs: String(
                          Math.max(0, Math.round(planTotal - read('rent') - read('first_year_child_costs'))),
                        ),
                      })
                    }
                  >
                    Reprendre les dépenses du budget annuel
                  </button>
                )}
              </fieldset>
            ))}
            <fieldset>
              <legend>Coût mensuel par enfant, selon l’âge</legend>
              <div className="formgrid">
                {childStages.map((s) => (
                  <label key={s.key}>
                    {s.label}
                    <input
                      inputMode="decimal"
                      value={form['child:' + s.key]}
                      onChange={(e) => setForm({ ...form, ['child:' + s.key]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
            <button className="primary wide" disabled={busy}>
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </form>
        </ModuleDrawer>
      )}
    </div>
  );
}
