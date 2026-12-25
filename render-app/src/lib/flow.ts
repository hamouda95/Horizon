// Natures d'opération et totaux par nature. C'est ici que se décide ce qui compte comme revenu, dépense ou ni l'un
// ni l'autre : un virement interne, une épargne ou une opération à vérifier n'est jamais une dépense.

export type FlowType = 'standard' | 'transfer' | 'refund' | 'savings' | 'investment' | 'review' | 'loan';
export const flowTypeLabels: Record<FlowType, string> = {
  standard: 'Entrée ou sortie courante',
  transfer: 'Transfert interne',
  refund: 'Remboursement',
  savings: 'Mouvement d’épargne',
  investment: 'Versement ou retrait de placement',
  review: 'À vérifier',
  loan: 'Prêt ou remboursement de créance',
};
export function isFlowType(value: unknown): value is FlowType {
  return (
    value === 'standard' ||
    value === 'transfer' ||
    value === 'refund' ||
    value === 'savings' ||
    value === 'investment' ||
    value === 'review' ||
    value === 'loan'
  );
}
export function flowTypeLabel(value: FlowType, kind: 'income' | 'expense') {
  if (value === 'standard') return kind === 'income' ? 'Entrée courante' : 'Sortie de consommation';
  return flowTypeLabels[value];
}
export type FlowEntry = {
  kind: 'income' | 'expense';
  amount: number;
  flowType?: FlowType;
  betweenMembers?: boolean;
};
export type FlowTotals = {
  income: number;
  expense: number;
  loanAdvances: number;
  loanRepayments: number;
  moneyIn: number;
  moneyOut: number;
  refundsReceived: number;
  refundsReversed: number;
  /** Échanges avec les autres membres, dans une vue personnelle seulement. */
  membersReceived: number;
  membersSent: number;
  transfersReceived: number;
  transfersSent: number;
  savingsDeposits: number;
  savingsWithdrawals: number;
  investmentDeposits: number;
  investmentWithdrawals: number;
  needsReviewReceived: number;
  needsReviewSent: number;
  confirmedBalance: number;
  availableBalance: number;
};
export function summarizeFlows(entries: FlowEntry[]): FlowTotals {
  const totals: FlowTotals = {
    income: 0,
    expense: 0,
    loanAdvances: 0,
    loanRepayments: 0,
    moneyIn: 0,
    moneyOut: 0,
    refundsReceived: 0,
    refundsReversed: 0,
    membersReceived: 0,
    membersSent: 0,
    transfersReceived: 0,
    transfersSent: 0,
    savingsDeposits: 0,
    savingsWithdrawals: 0,
    investmentDeposits: 0,
    investmentWithdrawals: 0,
    needsReviewReceived: 0,
    needsReviewSent: 0,
    confirmedBalance: 0,
    availableBalance: 0,
  };
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.amount) || entry.amount < 0) continue;
    if (entry.kind === 'income') totals.moneyIn += entry.amount;
    else totals.moneyOut += entry.amount;
    const type = entry.flowType || 'standard';
    if (type === 'standard') {
      if (entry.kind === 'income') totals.income += entry.amount;
      else totals.expense += entry.amount;
    } else if (type === 'refund') {
      if (entry.kind === 'income') totals.refundsReceived += entry.amount;
      else totals.refundsReversed += entry.amount;
    } else if (type === 'transfer' && entry.betweenMembers) {
      if (entry.kind === 'income') totals.membersReceived += entry.amount;
      else totals.membersSent += entry.amount;
    } else if (type === 'transfer') {
      if (entry.kind === 'income') totals.transfersReceived += entry.amount;
      else totals.transfersSent += entry.amount;
    } else if (type === 'savings') {
      if (entry.kind === 'income') totals.savingsWithdrawals += entry.amount;
      else totals.savingsDeposits += entry.amount;
    } else if (type === 'investment') {
      if (entry.kind === 'income') totals.investmentWithdrawals += entry.amount;
      else totals.investmentDeposits += entry.amount;
    } else if (type === 'loan') {
      if (entry.kind === 'income') totals.loanRepayments += entry.amount;
      else totals.loanAdvances += entry.amount;
    } else if (type === 'review') {
      if (entry.kind === 'income') totals.needsReviewReceived += entry.amount;
      else totals.needsReviewSent += entry.amount;
    }
  }
  totals.confirmedBalance = totals.income + totals.refundsReceived - totals.expense - totals.refundsReversed;
  totals.availableBalance =
    totals.confirmedBalance -
    totals.savingsDeposits +
    totals.savingsWithdrawals -
    totals.investmentDeposits +
    totals.investmentWithdrawals -
    totals.loanAdvances +
    totals.loanRepayments +
    totals.membersReceived -
    totals.membersSent;
  return totals;
}
