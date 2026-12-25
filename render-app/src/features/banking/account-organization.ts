// Regroupe les comptes par banque, par type ou par titulaire, et additionne leurs soldes connus.

const searchText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export function bankKey(value: string) {
  const s = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (/^(bnp|bnp paribas)(?: |$)/.test(s)) return 'bnp paribas';
  if (/^(bourso(?:bank)?|boursorama)(?: |$)/.test(s)) return 'boursobank';
  return s;
}
export function bankName(value: string | null | undefined) {
  const raw = value?.trim() || '';
  if (/^(cash|esp[eè]ces)$/i.test(raw)) return 'Espèces';
  if (
    !raw ||
    /^(?:cash|especes|ldds|livret(?: a| plus)?|pee|perco|pereco)$/i.test(
      raw.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    )
  )
    return 'Banque ou source à préciser';
  const key = bankKey(raw);
  return key === 'bnp paribas' ? 'BNP Paribas' : key === 'boursobank' ? 'BoursoBank' : raw;
}
export const SHARED_OWNER = 'shared';
export const sharedOwnerLabel = 'Commun ou non attribué';
/** Keeps the accounts of one person; SHARED_OWNER keeps those attributed to nobody known, '' keeps everything. */
export function accountsOfPerson<T extends { owner_person_id?: string | null }>(
  accounts: T[],
  personId: string,
  known: (id: string) => boolean = () => true,
) {
  return personId
    ? accounts.filter((a) =>
        personId === SHARED_OWNER
          ? !a.owner_person_id || !known(a.owner_person_id)
          : a.owner_person_id === personId,
      )
    : accounts;
}
export function accountGroups<
  T extends {
    source_name?: string | null;
    account_type: string;
    name: string;
    currency: string;
    balance_cents: number | null;
    effective_balance_cents?: number | null;
    owner_person_id?: string | null;
  },
>(
  accounts: T[],
  by: 'bank' | 'type' | 'person',
  search = '',
  typeName: (type: string) => string = (type) => type,
  personName: (id: string) => string | undefined = () => undefined,
) {
  const needle = searchText(search),
    groups = new Map<
      string,
      {
        key: string;
        label: string;
        accounts: T[];
        totals: Array<{ currency: string; known: number; missing: number; knownCount: number }>;
      }
    >();
  for (const a of accounts) {
    if (needle && !searchText([a.name, a.source_name, typeName(a.account_type)].join(' ')).includes(needle))
      continue;
    const label =
        by === 'bank'
          ? bankName(a.source_name)
          : by === 'person'
            ? (a.owner_person_id && personName(a.owner_person_id)) || sharedOwnerLabel
            : typeName(a.account_type),
      key =
        by === 'person'
          ? a.owner_person_id && personName(a.owner_person_id)
            ? a.owner_person_id
            : SHARED_OWNER
          : bankKey(label);
    const group = groups.get(key) || { key, label, accounts: [], totals: [] };
    group.accounts.push(a);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((g) => ({
      ...g,
      totals: [...new Set(g.accounts.map((a) => a.currency))].map((currency) => {
        const rows = g.accounts.filter((a) => a.currency === currency);
        return {
          currency,
          knownCount: rows.filter((a) => (a.effective_balance_cents ?? a.balance_cents) !== null).length,
          known: rows.reduce((n, a) => n + (a.effective_balance_cents ?? a.balance_cents ?? 0), 0),
          missing: rows.filter((a) => (a.effective_balance_cents ?? a.balance_cents) === null).length,
        };
      }),
    }))
    .sort(
      (a, b) =>
        Number(a.key === SHARED_OWNER) - Number(b.key === SHARED_OWNER) ||
        a.label.localeCompare(b.label, 'fr'),
    );
}
