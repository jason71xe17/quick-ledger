import {
  AutoUpsertResult,
  BillingCycle,
  CategorySummary,
  DailyTotal,
  DcaBuyMode,
  DcaPlan,
  DcaStatus,
  DividendFrequency,
  FixedIncome,
  FixedIncomeCycle,
  FixedIncomeStatus,
  FixedIncomeType,
  Loan,
  LoanRateChange,
  LoanStatus,
  LoanType,
  StockDividend,
  Subscription,
  Transaction,
  TransactionType,
} from '../types';
import {
  addDaysToToday,
  advanceBillingDate,
  getLocalDateString,
  getLocalISOTimestamp,
} from '../utils/date';
import {
  calculateDividendPayout,
  calculateGraceInterestPayment,
  calculateMonthlyAmortization,
  calculatePostGracePayment,
  getLoanTermInfo,
  normalizeLoanRateSchedule,
  splitLoanPayment,
} from '../utils/finance';
import { isGenericNote } from '../utils/notificationParser';

const STORAGE_KEY = 'quick_ledger_web_db_v1';

interface WebDbStore {
  nextId: number;
  transactions: Array<Transaction & { external_id?: string | null }>;
  subscriptions: Subscription[];
  loans: Loan[];
  stock_dividends: StockDividend[];
  dca_plans: DcaPlan[];
  fixed_incomes: FixedIncome[];
  settings: Record<string, string>;
}

export interface QuickLedgerBackupPayload {
  app: 'QuickLedger';
  schemaVersion: number;
  exportedAt: string;
  data: {
    transactions: Array<{
      amount: number;
      type: string;
      category: string;
      note: string;
      created_at: string;
      external_id: string | null;
      source: string;
    }>;
    subscriptions: Array<{
      name: string;
      amount: number;
      cycle: string;
      next_billing_date: string;
      category: string;
      color: string;
      is_active: number;
      note: string;
    }>;
    loans: Array<{
      name: string;
      loan_type: string;
      principal_total: number;
      remaining_principal: number;
      annual_rate: number;
      monthly_payment: number;
      total_months?: number;
      remaining_months: number;
      grace_months_remaining?: number;
      rate_schedule?: LoanRateChange[];
      payment_day: number;
      remind_days_before: number;
      remind_enabled: number;
      is_active: number;
      status?: string;
      ended_at?: string;
      note: string;
    }>;
    stock_dividends: Array<{
      symbol: string;
      name: string;
      shares: number;
      dividend_per_share: number;
      frequency: string;
      remittance_fee: number;
      apply_nhi: number;
      pay_date: string;
      note: string;
    }>;
    dca_plans?: Array<{
      symbol: string;
      name: string;
      broker: string;
      amount: number;
      fee: number;
      deduct_days: string;
      buy_mode?: string;
      total_shares?: number;
      last_price?: number;
      last_price_currency?: string;
      last_price_updated_at?: string;
      total_invested: number;
      invested_count: number;
      is_active: number;
      status?: string;
      ended_at?: string;
      note: string;
    }>;
    fixed_incomes?: Array<{
      name: string;
      income_type: string;
      amount: number;
      cycle: string;
      pay_day: number;
      start_date: string;
      end_date: string;
      deposit: number;
      received_count: number;
      total_received: number;
      is_active: number;
      status?: string;
      ended_at?: string;
      settlement_note?: string;
      note: string;
    }>;
    settings: Array<{ key: string; value: string }>;
  };
}

function createEmptyStore(): WebDbStore {
  return {
    nextId: 1,
    transactions: [],
    subscriptions: [],
    loans: [],
    stock_dividends: [],
    dca_plans: [],
    fixed_incomes: [],
    settings: { monthly_budget: '20000' },
  };
}

function readStore(): WebDbStore {
  try {
    const raw =
      typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return createEmptyStore();
    const parsed = JSON.parse(raw) as Partial<WebDbStore>;
    return {
      nextId: parsed.nextId ?? 1,
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      subscriptions: Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [],
      loans: Array.isArray(parsed.loans) ? parsed.loans : [],
      stock_dividends: Array.isArray(parsed.stock_dividends)
        ? parsed.stock_dividends
        : [],
      dca_plans: Array.isArray(parsed.dca_plans) ? parsed.dca_plans : [],
      fixed_incomes: Array.isArray(parsed.fixed_incomes)
        ? parsed.fixed_incomes
        : [],
      settings: parsed.settings ?? { monthly_budget: '20000' },
    };
  } catch {
    return createEmptyStore();
  }
}

function writeStore(store: WebDbStore): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  }
}

export async function initDatabase(): Promise<void> {
  const store = readStore();
  writeStore(store);
}

export async function addTransaction(
  amount: number,
  category: string,
  note: string = '',
  createdAt?: string,
  externalId?: string,
  source: string = 'manual',
  type: TransactionType = 'expense'
): Promise<number> {
  const store = readStore();
  const id = store.nextId++;
  store.transactions.push({
    id,
    amount,
    type,
    category,
    note: note.trim(),
    created_at: createdAt ?? getLocalISOTimestamp(),
    external_id: externalId ?? null,
    source,
  });
  writeStore(store);
  return id;
}

function mergeSourceTags(existingSource: string, newSource: string): string {
  const tags = new Set(
    `${existingSource}+${newSource}`
      .split('+')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  return Array.from(tags).join('+');
}

function areClearlyDifferentMerchants(a: string, b: string): boolean {
  if (isGenericNote(a) || isGenericNote(b)) return false;
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (na === nb || na.includes(nb) || nb.includes(na)) return false;
  return true;
}

export async function upsertAutoTransaction(input: {
  amount: number;
  category: string;
  note: string;
  source: string;
  createdAt?: string;
  externalId?: string;
  windowMinutes?: number;
}): Promise<AutoUpsertResult> {
  const store = readStore();
  const ts = input.createdAt ?? getLocalISOTimestamp();
  const windowMs = (input.windowMinutes ?? 10) * 60 * 1000;
  const incomingNote = input.note.trim();

  if (input.externalId) {
    const exact = store.transactions.find((t) => t.external_id === input.externalId);
    if (exact) {
      return {
        status: 'duplicate',
        id: exact.id,
        note: exact.note,
        category: exact.category,
        source: exact.source ?? input.source,
      };
    }
  }

  const tsMs = new Date(ts).getTime();
  const candidates = store.transactions.filter((t) => {
    if (t.amount !== input.amount || (t.source ?? 'manual') === 'manual') return false;
    const diff = Math.abs(new Date(t.created_at).getTime() - tsMs);
    return Number.isFinite(diff) && diff <= windowMs;
  });

  for (const existing of candidates) {
    if (areClearlyDifferentMerchants(existing.note, incomingNote)) continue;

    const shouldUpgradeNote =
      isGenericNote(existing.note) && !isGenericNote(incomingNote);
    existing.note = shouldUpgradeNote ? incomingNote : existing.note;
    existing.category = shouldUpgradeNote
      ? input.category
      : existing.category === 'other' && input.category !== 'other'
        ? input.category
        : existing.category;
    existing.source = mergeSourceTags(existing.source ?? 'auto', input.source);
    if (!existing.external_id && input.externalId) {
      existing.external_id = input.externalId;
    }
    writeStore(store);

    return {
      status: 'merged',
      id: existing.id,
      note: existing.note,
      category: existing.category,
      source: existing.source,
    };
  }

  const id = await addTransaction(
    input.amount,
    input.category,
    incomingNote,
    ts,
    input.externalId,
    input.source,
    'expense'
  );
  return {
    status: 'inserted',
    id,
    note: incomingNote,
    category: input.category,
    source: input.source,
  };
}

export async function importTransactionsBatch(
  items: Array<{
    amount: number;
    category: string;
    note: string;
    createdAt: string;
    externalId: string;
  }>
): Promise<{ inserted: number; duplicates: number }> {
  const store = readStore();
  const existingKeys = new Set(
    store.transactions.map((t) => t.external_id).filter(Boolean)
  );
  let inserted = 0;
  let duplicates = 0;

  for (const item of items) {
    if (item.externalId && existingKeys.has(item.externalId)) {
      duplicates++;
      continue;
    }
    store.transactions.push({
      id: store.nextId++,
      amount: item.amount,
      type: 'expense',
      category: item.category,
      note: item.note.trim(),
      created_at: item.createdAt,
      external_id: item.externalId,
      source: 'csv',
    });
    if (item.externalId) existingKeys.add(item.externalId);
    inserted++;
  }

  writeStore(store);
  return { inserted, duplicates };
}

export async function deleteTransaction(id: number): Promise<void> {
  const store = readStore();
  store.transactions = store.transactions.filter((t) => t.id !== id);
  writeStore(store);
}

export async function getRecentTransactions(limit: number = 60): Promise<Transaction[]> {
  const store = readStore();
  return [...store.transactions]
    .sort((a, b) =>
      b.created_at.localeCompare(a.created_at) || b.id - a.id
    )
    .slice(0, limit);
}

export async function getTransactionsForMonth(
  yearMonth: string
): Promise<Transaction[]> {
  const store = readStore();
  return store.transactions
    .filter((t) => t.created_at.slice(0, 7) === yearMonth)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
}

export async function getMonthTotal(
  yearMonth: string,
  type: TransactionType = 'expense'
): Promise<number> {
  const store = readStore();
  return store.transactions
    .filter(
      (t) =>
        t.created_at.slice(0, 7) === yearMonth &&
        (t.type ?? 'expense') === type
    )
    .reduce((acc, t) => acc + t.amount, 0);
}

export async function getTodayTotal(
  type: TransactionType = 'expense'
): Promise<number> {
  const store = readStore();
  const today = getLocalDateString();
  return store.transactions
    .filter(
      (t) =>
        t.created_at.slice(0, 10) === today && (t.type ?? 'expense') === type
    )
    .reduce((acc, t) => acc + t.amount, 0);
}

export async function getCategorySummaryForMonth(
  yearMonth: string,
  type: TransactionType = 'expense'
): Promise<CategorySummary[]> {
  const store = readStore();
  const map = new Map<string, CategorySummary>();
  for (const t of store.transactions) {
    if (t.created_at.slice(0, 7) !== yearMonth || (t.type ?? 'expense') !== type) {
      continue;
    }
    const existing = map.get(t.category);
    if (existing) {
      existing.total += t.amount;
      existing.count += 1;
    } else {
      map.set(t.category, { category: t.category, total: t.amount, count: 1 });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total);
}

export async function getDailyTotalsSince(startDate: string): Promise<DailyTotal[]> {
  const store = readStore();
  const map = new Map<string, number>();
  for (const t of store.transactions) {
    const day = t.created_at.slice(0, 10);
    if (day < startDate || (t.type ?? 'expense') !== 'expense') continue;
    map.set(day, (map.get(day) ?? 0) + t.amount);
  }
  return Array.from(map.entries())
    .map(([day, total]) => ({ day, total }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

export async function getTableCounts(): Promise<{
  transactions: number;
  subscriptions: number;
  loans: number;
  dividends: number;
  dcaPlans: number;
}> {
  const store = readStore();
  return {
    transactions: store.transactions.length,
    subscriptions: store.subscriptions.length,
    loans: store.loans.length,
    dividends: store.stock_dividends.length,
    dcaPlans: store.dca_plans.length,
  };
}

// ==========================================
// Subscriptions
// ==========================================

export async function getAllSubscriptions(): Promise<Subscription[]> {
  const store = readStore();
  return [...store.subscriptions].sort(
    (a, b) =>
      b.is_active - a.is_active ||
      a.next_billing_date.localeCompare(b.next_billing_date)
  );
}

export async function addSubscription(input: {
  name: string;
  amount: number;
  cycle: BillingCycle;
  next_billing_date: string;
  category?: string;
  color?: string;
  note?: string;
}): Promise<number> {
  const store = readStore();
  const id = store.nextId++;
  store.subscriptions.push({
    id,
    name: input.name.trim(),
    amount: input.amount,
    cycle: input.cycle,
    next_billing_date: input.next_billing_date,
    category: input.category ?? 'subscription',
    color: input.color ?? '#0F766E',
    is_active: 1,
    note: (input.note ?? '').trim(),
  });
  writeStore(store);
  return id;
}

export async function updateSubscription(
  id: number,
  input: {
    name: string;
    amount: number;
    cycle: BillingCycle;
    next_billing_date: string;
    color: string;
    note: string;
  }
): Promise<void> {
  const store = readStore();
  const sub = store.subscriptions.find((s) => s.id === id);
  if (sub) {
    sub.name = input.name.trim();
    sub.amount = input.amount;
    sub.cycle = input.cycle;
    sub.next_billing_date = input.next_billing_date;
    sub.color = input.color;
    sub.note = input.note.trim();
    writeStore(store);
  }
}

export async function toggleSubscriptionActive(
  id: number,
  isActive: boolean
): Promise<void> {
  const store = readStore();
  const sub = store.subscriptions.find((s) => s.id === id);
  if (sub) {
    sub.is_active = isActive ? 1 : 0;
    writeStore(store);
  }
}

export async function deleteSubscription(id: number): Promise<void> {
  const store = readStore();
  store.subscriptions = store.subscriptions.filter((s) => s.id !== id);
  writeStore(store);
}

export async function logSubscriptionCharge(sub: Subscription): Promise<string> {
  const store = readStore();
  const nextDate = advanceBillingDate(sub.next_billing_date, sub.cycle);
  store.transactions.push({
    id: store.nextId++,
    amount: sub.amount,
    type: 'expense',
    category: 'subscription',
    note: `${sub.name} (${sub.cycle === 'yearly' ? '年繳' : '月繳'})`,
    created_at: getLocalISOTimestamp(),
    external_id: null,
    source: 'subscription',
  });
  const target = store.subscriptions.find((s) => s.id === sub.id);
  if (target) target.next_billing_date = nextDate;
  writeStore(store);
  return nextDate;
}

export async function getMonthlySubscriptionEquivalent(): Promise<number> {
  const store = readStore();
  return store.subscriptions
    .filter((s) => s.is_active === 1)
    .reduce((acc, s) => acc + (s.cycle === 'yearly' ? s.amount / 12 : s.amount), 0);
}

// ==========================================
// Loans
// ==========================================

export async function getAllLoans(): Promise<Loan[]> {
  const store = readStore();
  return [...store.loans]
    .map((l) => ({
      ...l,
      total_months: Math.max(l.total_months || 0, l.remaining_months || 0),
      rate_schedule: normalizeLoanRateSchedule(l.rate_schedule),
      status: l.status ?? (l.is_active === 1 ? 'active' : 'paused'),
      ended_at: l.ended_at ?? '',
    }))
    .sort((a, b) => b.is_active - a.is_active || a.payment_day - b.payment_day);
}

export async function addLoan(input: {
  name: string;
  loan_type: LoanType;
  principal_total: number;
  remaining_principal: number;
  annual_rate: number;
  monthly_payment: number;
  total_months?: number;
  remaining_months: number;
  grace_months_remaining: number;
  rate_schedule?: LoanRateChange[];
  payment_day: number;
  remind_days_before: number;
  remind_enabled: boolean;
  notification_id?: string | null;
  note?: string;
}): Promise<number> {
  const store = readStore();
  const id = store.nextId++;
  store.loans.push({
    id,
    name: input.name.trim(),
    loan_type: input.loan_type,
    principal_total: input.principal_total,
    remaining_principal: input.remaining_principal,
    annual_rate: input.annual_rate,
    monthly_payment: input.monthly_payment,
    total_months: Math.max(
      Math.round(input.total_months || 0),
      Math.round(input.remaining_months || 1)
    ),
    remaining_months: input.remaining_months,
    grace_months_remaining: Math.max(0, Math.round(input.grace_months_remaining)),
    rate_schedule: normalizeLoanRateSchedule(input.rate_schedule),
    payment_day: input.payment_day,
    remind_days_before: input.remind_days_before,
    remind_enabled: input.remind_enabled ? 1 : 0,
    notification_id: input.notification_id ?? null,
    is_active: 1,
    status: 'active',
    ended_at: '',
    note: (input.note ?? '').trim(),
  });
  writeStore(store);
  return id;
}

export async function updateLoan(
  id: number,
  input: {
    name: string;
    loan_type: LoanType;
    principal_total: number;
    remaining_principal: number;
    annual_rate: number;
    monthly_payment: number;
    total_months?: number;
    remaining_months: number;
    grace_months_remaining: number;
    rate_schedule?: LoanRateChange[];
    payment_day: number;
    remind_days_before: number;
    remind_enabled: boolean;
    notification_id?: string | null;
    note: string;
  }
): Promise<void> {
  const store = readStore();
  const loan = store.loans.find((l) => l.id === id);
  if (loan) {
    loan.name = input.name.trim();
    loan.loan_type = input.loan_type;
    loan.principal_total = input.principal_total;
    loan.remaining_principal = input.remaining_principal;
    loan.annual_rate = input.annual_rate;
    loan.monthly_payment = input.monthly_payment;
    loan.total_months = Math.max(
      Math.round(input.total_months || loan.total_months || 0),
      Math.round(input.remaining_months || 1)
    );
    loan.remaining_months = input.remaining_months;
    loan.grace_months_remaining = Math.max(
      0,
      Math.round(input.grace_months_remaining)
    );
    if (input.rate_schedule !== undefined) {
      loan.rate_schedule = normalizeLoanRateSchedule(input.rate_schedule);
    }
    loan.payment_day = input.payment_day;
    loan.remind_days_before = input.remind_days_before;
    loan.remind_enabled = input.remind_enabled ? 1 : 0;
    loan.notification_id = input.notification_id ?? null;
    loan.note = input.note.trim();
    writeStore(store);
  }
}

export async function updateLoanRateSchedule(
  id: number,
  input: {
    total_months: number;
    rate_schedule: LoanRateChange[];
    annual_rate?: number;
    monthly_payment?: number;
  }
): Promise<void> {
  const store = readStore();
  const loan = store.loans.find((l) => l.id === id);
  if (loan) {
    loan.total_months = Math.max(1, Math.round(input.total_months));
    loan.rate_schedule = normalizeLoanRateSchedule(input.rate_schedule);
    if (input.annual_rate !== undefined && input.monthly_payment !== undefined) {
      loan.annual_rate = input.annual_rate;
      loan.monthly_payment = Math.round(input.monthly_payment);
    }
    writeStore(store);
  }
}

export async function setLoanNotificationId(
  id: number,
  notificationId: string | null
): Promise<void> {
  const store = readStore();
  const loan = store.loans.find((l) => l.id === id);
  if (loan) {
    loan.notification_id = notificationId;
    writeStore(store);
  }
}

export async function toggleLoanActive(id: number, isActive: boolean): Promise<void> {
  const store = readStore();
  const loan = store.loans.find((l) => l.id === id);
  if (loan) {
    loan.is_active = isActive ? 1 : 0;
    loan.status = isActive ? 'active' : 'paused';
    writeStore(store);
  }
}

export async function archiveLoanStatus(
  id: number,
  status: Extract<LoanStatus, 'paid_off' | 'refinanced'>
): Promise<void> {
  const store = readStore();
  const loan = store.loans.find((l) => l.id === id);
  if (loan) {
    loan.is_active = 0;
    loan.status = status;
    loan.ended_at = getLocalDateString();
    loan.notification_id = null;
    loan.remind_enabled = 0;
    if (status === 'paid_off') {
      loan.remaining_principal = 0;
      loan.remaining_months = 0;
    }
    writeStore(store);
  }
}

export async function deleteLoan(id: number): Promise<void> {
  const store = readStore();
  store.loans = store.loans.filter((l) => l.id !== id);
  writeStore(store);
}

export async function logLoanPayment(loan: Loan): Promise<{
  principalPart: number;
  interestPart: number;
  nextPrincipal: number;
  graceEnded: boolean;
  rateAdjusted: boolean;
  nextAnnualRate: number;
  nextMonthlyPayment: number;
}> {
  const store = readStore();
  const currentGrace = Math.max(0, loan.grace_months_remaining ?? 0);
  const split = splitLoanPayment(
    loan.remaining_principal,
    loan.annual_rate,
    loan.monthly_payment,
    currentGrace
  );
  const nextMonths = Math.max(0, loan.remaining_months - 1);
  const nextGrace = Math.max(0, currentGrace - 1);
  const graceEnded = currentGrace === 1 && nextGrace === 0 && nextMonths > 0;

  const { totalMonths } = getLoanTermInfo(loan);
  const upcomingTerm = totalMonths - nextMonths + 1;
  const schedule = normalizeLoanRateSchedule(loan.rate_schedule);
  const matchingRule =
    nextMonths > 0
      ? schedule.find((r) => r.start_term === upcomingTerm)
      : undefined;

  const rateAdjusted =
    matchingRule !== undefined &&
    Math.abs(matchingRule.annual_rate - loan.annual_rate) > 1e-6;
  const nextAnnualRate = matchingRule
    ? matchingRule.annual_rate
    : loan.annual_rate;

  let nextMonthlyPayment = loan.monthly_payment;
  if (nextMonths > 0 && (graceEnded || rateAdjusted)) {
    nextMonthlyPayment =
      nextGrace > 0
        ? calculateGraceInterestPayment(split.nextPrincipal, nextAnnualRate)
        : calculateMonthlyAmortization(
            split.nextPrincipal,
            nextAnnualRate,
            nextMonths
          );
  }

  const noteText =
    currentGrace > 0
      ? `${loan.name}（寬限期只還息 ${split.interestPart.toLocaleString()}）`
      : `${loan.name}（本金 ${split.principalPart.toLocaleString()} / 息 ${split.interestPart.toLocaleString()}）`;

  store.transactions.push({
    id: store.nextId++,
    amount: loan.monthly_payment,
    type: 'expense',
    category: 'loan',
    note: noteText,
    created_at: getLocalISOTimestamp(),
    external_id: null,
    source: 'loan',
  });

  const target = store.loans.find((l) => l.id === loan.id);
  if (target) {
    target.remaining_principal = split.nextPrincipal;
    target.remaining_months = nextMonths;
    target.grace_months_remaining = nextGrace;
    target.annual_rate = nextAnnualRate;
    target.monthly_payment = nextMonthlyPayment;
  }
  writeStore(store);
  return {
    ...split,
    graceEnded,
    rateAdjusted,
    nextAnnualRate,
    nextMonthlyPayment,
  };
}

export async function getMonthlyLoanTotal(): Promise<number> {
  const store = readStore();
  return store.loans
    .filter((l) => l.is_active === 1 && (l.status ?? 'active') === 'active')
    .reduce((acc, l) => acc + l.monthly_payment, 0);
}

// ==========================================
// Stock Dividends
// ==========================================

export async function getAllStockDividends(): Promise<StockDividend[]> {
  const store = readStore();
  return [...store.stock_dividends].sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export async function addStockDividend(input: {
  symbol: string;
  name: string;
  shares: number;
  dividend_per_share: number;
  frequency: DividendFrequency;
  remittance_fee: number;
  apply_nhi: boolean;
  pay_date?: string;
  note?: string;
}): Promise<number> {
  const store = readStore();
  const id = store.nextId++;
  store.stock_dividends.push({
    id,
    symbol: input.symbol.trim().toUpperCase(),
    name: input.name.trim(),
    shares: Math.max(0, Math.round(input.shares)),
    dividend_per_share: input.dividend_per_share,
    frequency: input.frequency,
    remittance_fee: input.remittance_fee,
    apply_nhi: input.apply_nhi ? 1 : 0,
    pay_date: (input.pay_date ?? '').trim(),
    note: (input.note ?? '').trim(),
  });
  writeStore(store);
  return id;
}

export async function updateStockDividend(
  id: number,
  input: {
    symbol: string;
    name: string;
    shares: number;
    dividend_per_share: number;
    frequency: DividendFrequency;
    remittance_fee: number;
    apply_nhi: boolean;
    pay_date: string;
    note: string;
  }
): Promise<void> {
  const store = readStore();
  const item = store.stock_dividends.find((d) => d.id === id);
  if (item) {
    item.symbol = input.symbol.trim().toUpperCase();
    item.name = input.name.trim();
    item.shares = Math.max(0, Math.round(input.shares));
    item.dividend_per_share = input.dividend_per_share;
    item.frequency = input.frequency;
    item.remittance_fee = input.remittance_fee;
    item.apply_nhi = input.apply_nhi ? 1 : 0;
    item.pay_date = input.pay_date.trim();
    item.note = input.note.trim();
    writeStore(store);
  }
}

export async function deleteStockDividend(id: number): Promise<void> {
  const store = readStore();
  store.stock_dividends = store.stock_dividends.filter((d) => d.id !== id);
  writeStore(store);
}

export async function getMonthlyDividendAverage(): Promise<number> {
  const items = await getAllStockDividends();
  return items.reduce((acc, item) => acc + calculateDividendPayout(item).monthlyAvgNet, 0);
}

// ==========================================
// DCA Plans (定期定額投資)
// ==========================================

export function countDeductDaysPerMonth(deductDays: string): number {
  const days = deductDays
    .split(/[,，、\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 31);
  return Math.max(1, days.length);
}

export async function getAllDcaPlans(): Promise<DcaPlan[]> {
  const store = readStore();
  return [...store.dca_plans]
    .map((p) => ({
      ...p,
      buy_mode: p.buy_mode ?? 'whole_shares',
      total_shares: Number(p.total_shares ?? 0) || 0,
      last_price: Number(p.last_price ?? 0) || 0,
      last_price_currency: p.last_price_currency || 'TWD',
      last_price_updated_at: p.last_price_updated_at ?? '',
      status: p.status ?? (p.is_active === 1 ? 'active' : 'paused'),
      ended_at: p.ended_at ?? '',
    }))
    .sort((a, b) => b.is_active - a.is_active || a.symbol.localeCompare(b.symbol));
}

export async function addDcaPlan(input: {
  symbol: string;
  name: string;
  broker?: string;
  amount: number;
  fee?: number;
  deduct_days: string;
  buy_mode?: DcaBuyMode;
  total_shares?: number;
  last_price?: number;
  last_price_currency?: string;
  last_price_updated_at?: string;
  total_invested?: number;
  invested_count?: number;
  note?: string;
}): Promise<number> {
  const store = readStore();
  const id = store.nextId++;
  store.dca_plans.push({
    id,
    symbol: input.symbol.trim().toUpperCase(),
    name: input.name.trim(),
    broker: (input.broker ?? '').trim(),
    amount: input.amount,
    fee: Math.max(0, Math.round(input.fee ?? 1)),
    deduct_days: input.deduct_days.trim() || '6',
    buy_mode: input.buy_mode ?? 'whole_shares',
    total_shares: Math.max(0, Number(input.total_shares ?? 0) || 0),
    last_price: Math.max(0, Number(input.last_price ?? 0) || 0),
    last_price_currency: (input.last_price_currency ?? 'TWD').trim() || 'TWD',
    last_price_updated_at: (input.last_price_updated_at ?? '').trim(),
    total_invested: Math.max(0, Math.round(input.total_invested ?? 0)),
    invested_count: Math.max(0, Math.round(input.invested_count ?? 0)),
    is_active: 1,
    status: 'active',
    ended_at: '',
    note: (input.note ?? '').trim(),
  });
  writeStore(store);
  return id;
}

export async function updateDcaPlan(
  id: number,
  input: {
    symbol: string;
    name: string;
    broker: string;
    amount: number;
    fee: number;
    deduct_days: string;
    buy_mode?: DcaBuyMode;
    total_shares?: number;
    last_price?: number;
    last_price_currency?: string;
    last_price_updated_at?: string;
    total_invested: number;
    invested_count: number;
    note: string;
  }
): Promise<void> {
  const store = readStore();
  const plan = store.dca_plans.find((p) => p.id === id);
  if (plan) {
    plan.symbol = input.symbol.trim().toUpperCase();
    plan.name = input.name.trim();
    plan.broker = input.broker.trim();
    plan.amount = input.amount;
    plan.fee = Math.max(0, Math.round(input.fee));
    plan.deduct_days = input.deduct_days.trim() || '6';
    plan.buy_mode = input.buy_mode ?? plan.buy_mode ?? 'whole_shares';
    plan.total_shares = Math.max(0, Number(input.total_shares ?? plan.total_shares ?? 0) || 0);
    plan.last_price = Math.max(0, Number(input.last_price ?? plan.last_price ?? 0) || 0);
    plan.last_price_currency =
      (input.last_price_currency ?? plan.last_price_currency ?? 'TWD').trim() ||
      'TWD';
    plan.last_price_updated_at =
      (input.last_price_updated_at ?? plan.last_price_updated_at ?? '').trim();
    plan.total_invested = Math.max(0, Math.round(input.total_invested));
    plan.invested_count = Math.max(0, Math.round(input.invested_count));
    plan.note = input.note.trim();
    writeStore(store);
  }
}

export async function updateDcaPlanPrice(
  id: number,
  input: {
    last_price: number;
    last_price_currency?: string;
    last_price_updated_at?: string;
  }
): Promise<void> {
  const store = readStore();
  const plan = store.dca_plans.find((p) => p.id === id);
  if (plan) {
    plan.last_price = Math.max(0, Number(input.last_price) || 0);
    plan.last_price_currency =
      (input.last_price_currency ?? plan.last_price_currency ?? 'TWD').trim() ||
      'TWD';
    plan.last_price_updated_at = (
      input.last_price_updated_at ?? getLocalISOTimestamp()
    ).trim();
    writeStore(store);
  }
}

export async function toggleDcaPlanActive(
  id: number,
  isActive: boolean
): Promise<void> {
  const store = readStore();
  const plan = store.dca_plans.find((p) => p.id === id);
  if (plan) {
    plan.is_active = isActive ? 1 : 0;
    plan.status = isActive ? 'active' : 'paused';
    plan.ended_at = isActive ? '' : getLocalDateString();
    writeStore(store);
  }
}

export async function setDcaPlanStatus(
  id: number,
  status: DcaStatus
): Promise<void> {
  const store = readStore();
  const plan = store.dca_plans.find((p) => p.id === id);
  if (plan) {
    plan.is_active = status === 'active' ? 1 : 0;
    plan.status = status;
    plan.ended_at = status === 'stopped' ? getLocalDateString() : '';
    writeStore(store);
  }
}

export async function deleteDcaPlan(id: number): Promise<void> {
  const store = readStore();
  store.dca_plans = store.dca_plans.filter((p) => p.id !== id);
  writeStore(store);
}

export async function logDcaExecution(
  plan: DcaPlan,
  override?: {
    actualStockCost: number;
    fee: number;
    sharesBought: number;
    executionPrice?: number;
  }
): Promise<void> {
  const store = readStore();
  const actualStockCost = Math.max(
    0,
    Math.round(override ? override.actualStockCost : plan.amount)
  );
  const fee = Math.max(0, Math.round(override ? override.fee : plan.fee));
  const sharesBought = Math.max(
    0,
    Number(override ? override.sharesBought : 0) || 0
  );
  const execPrice =
    override?.executionPrice && override.executionPrice > 0
      ? override.executionPrice
      : plan.last_price;
  const totalOut = actualStockCost + fee;

  const detailParts: string[] = [];
  if (sharesBought > 0) {
    const shareStr = Number.isInteger(sharesBought)
      ? `${sharesBought} 股`
      : `${Math.round(sharesBought * 10000) / 10000} 股`;
    detailParts.push(
      execPrice > 0 ? `${shareStr} @ ${execPrice}` : shareStr
    );
  }
  if (fee > 0) {
    detailParts.push(`含手續費 ${fee}`);
  }
  const detailText =
    detailParts.length > 0 ? `（${detailParts.join(' · ')}）` : '';

  store.transactions.push({
    id: store.nextId++,
    amount: totalOut,
    type: 'expense',
    category: 'investment',
    note: `定期定額 ${plan.symbol} ${plan.name}${detailText}`,
    created_at: getLocalISOTimestamp(),
    external_id: null,
    source: 'dca',
  });
  const target = store.dca_plans.find((p) => p.id === plan.id);
  if (target) {
    target.total_invested += actualStockCost;
    target.invested_count += 1;
    target.total_shares = Math.round(((target.total_shares ?? 0) + sharesBought) * 10000) / 10000;
    if (execPrice > 0) {
      target.last_price = execPrice;
      target.last_price_updated_at = getLocalISOTimestamp();
    }
  }
  writeStore(store);
}

export async function getMonthlyDcaTotal(): Promise<number> {
  const plans = await getAllDcaPlans();
  return plans
    .filter((p) => p.is_active === 1 && p.status === 'active')
    .reduce(
      (acc, p) => acc + p.amount * countDeductDaysPerMonth(p.deduct_days),
      0
    );
}

// ==========================================
// Fixed Incomes (固定收入：房租 / 車位 / 合約結算)
// ==========================================

export function fixedIncomeMonthlyEquivalent(
  amount: number,
  cycle: FixedIncomeCycle
): number {
  switch (cycle) {
    case 'quarterly':
      return amount / 3;
    case 'semiannual':
      return amount / 6;
    case 'yearly':
      return amount / 12;
    case 'monthly':
    default:
      return amount;
  }
}

export async function getAllFixedIncomes(): Promise<FixedIncome[]> {
  const store = readStore();
  return [...store.fixed_incomes]
    .map((item) => ({
      ...item,
      end_date: item.end_date ?? '',
      deposit: item.deposit ?? 0,
      received_count: item.received_count ?? 0,
      total_received: item.total_received ?? 0,
      status: item.status ?? (item.is_active === 1 ? 'active' : 'paused'),
      ended_at: item.ended_at ?? '',
      settlement_note: item.settlement_note ?? '',
      note: item.note ?? '',
    }))
    .sort((a, b) => {
      if (a.is_active !== b.is_active) return b.is_active - a.is_active;
      if (a.pay_day !== b.pay_day) return a.pay_day - b.pay_day;
      return b.id - a.id;
    });
}

export async function addFixedIncome(input: {
  name: string;
  income_type: FixedIncomeType;
  amount: number;
  cycle: FixedIncomeCycle;
  pay_day: number;
  start_date: string;
  end_date?: string;
  deposit?: number;
  received_count?: number;
  total_received?: number;
  note?: string;
}): Promise<number> {
  const store = readStore();
  const id = store.nextId++;
  store.fixed_incomes.push({
    id,
    name: input.name.trim(),
    income_type: input.income_type,
    amount: Math.round(input.amount),
    cycle: input.cycle,
    pay_day: Math.min(31, Math.max(1, Math.round(input.pay_day || 5))),
    start_date: input.start_date || getLocalDateString(),
    end_date: (input.end_date ?? '').trim(),
    deposit: Math.max(0, Math.round(input.deposit ?? 0)),
    received_count: Math.max(0, Math.round(input.received_count ?? 0)),
    total_received: Math.max(0, Math.round(input.total_received ?? 0)),
    is_active: 1,
    status: 'active',
    ended_at: '',
    settlement_note: '',
    note: (input.note ?? '').trim(),
  });
  writeStore(store);
  return id;
}

export async function updateFixedIncome(
  id: number,
  input: {
    name: string;
    income_type: FixedIncomeType;
    amount: number;
    cycle: FixedIncomeCycle;
    pay_day: number;
    start_date: string;
    end_date: string;
    deposit: number;
    received_count: number;
    total_received: number;
    note: string;
  }
): Promise<void> {
  const store = readStore();
  const item = store.fixed_incomes.find((f) => f.id === id);
  if (item) {
    item.name = input.name.trim();
    item.income_type = input.income_type;
    item.amount = Math.round(input.amount);
    item.cycle = input.cycle;
    item.pay_day = Math.min(31, Math.max(1, Math.round(input.pay_day || 5)));
    item.start_date = input.start_date || getLocalDateString();
    item.end_date = input.end_date.trim();
    item.deposit = Math.max(0, Math.round(input.deposit));
    item.received_count = Math.max(0, Math.round(input.received_count));
    item.total_received = Math.max(0, Math.round(input.total_received));
    item.note = input.note.trim();
    writeStore(store);
  }
}

export async function toggleFixedIncomeActive(
  id: number,
  isActive: boolean
): Promise<void> {
  const store = readStore();
  const item = store.fixed_incomes.find((f) => f.id === id);
  if (item) {
    item.is_active = isActive ? 1 : 0;
    item.status = isActive ? 'active' : 'paused';
    writeStore(store);
  }
}

export async function deleteFixedIncome(id: number): Promise<void> {
  const store = readStore();
  store.fixed_incomes = store.fixed_incomes.filter((f) => f.id !== id);
  writeStore(store);
}

export async function logFixedIncomeReceipt(item: FixedIncome): Promise<void> {
  const store = readStore();
  const amt = Math.round(item.amount);
  store.transactions.push({
    id: store.nextId++,
    amount: amt,
    type: 'income',
    category: 'inc_other',
    note: `${item.name}（收租／固定入帳）`,
    created_at: getLocalISOTimestamp(),
    external_id: null,
    source: 'fixed_income',
  });
  const target = store.fixed_incomes.find((f) => f.id === item.id);
  if (target) {
    target.received_count = (target.received_count ?? 0) + 1;
    target.total_received = (target.total_received ?? 0) + amt;
  }
  writeStore(store);
}

export async function renewFixedIncome(
  id: number,
  nextEndDate: string,
  nextAmount: number
): Promise<void> {
  const store = readStore();
  const item = store.fixed_incomes.find((f) => f.id === id);
  if (item) {
    item.end_date = nextEndDate.trim();
    item.amount = Math.round(nextAmount);
    item.is_active = 1;
    item.status = 'active';
    item.ended_at = '';
    writeStore(store);
  }
}

export async function settleFixedIncome(
  item: FixedIncome,
  options: {
    status: 'ended' | 'terminated_early';
    endedAt: string;
    penaltyAmount: number;
    proratedAmount: number;
    utilityDeduction: number;
    refundDeposit: number;
    logSettlementIncome: boolean;
    settlementNote: string;
  }
): Promise<void> {
  const store = readStore();
  const extraIncome = Math.max(
    0,
    Math.round(options.penaltyAmount + options.proratedAmount)
  );
  if (options.logSettlementIncome && extraIncome > 0) {
    store.transactions.push({
      id: store.nextId++,
      amount: extraIncome,
      type: 'income',
      category: 'inc_other',
      note: `${item.name}（${options.status === 'terminated_early' ? '提早解約結算' : '租約到期尾款'}）`,
      created_at: getLocalISOTimestamp(),
      external_id: null,
      source: 'fixed_income',
    });
  }
  const target = store.fixed_incomes.find((f) => f.id === item.id);
  if (target) {
    target.is_active = 0;
    target.status = options.status;
    target.ended_at = options.endedAt || getLocalDateString();
    target.total_received = (target.total_received ?? 0) + extraIncome;
    target.settlement_note = options.settlementNote.trim();
  }
  writeStore(store);
}

export async function getMonthlyFixedIncomeTotal(): Promise<number> {
  const items = await getAllFixedIncomes();
  return items
    .filter((item) => item.is_active === 1 && item.status === 'active')
    .reduce(
      (acc, item) => acc + fixedIncomeMonthlyEquivalent(item.amount, item.cycle),
      0
    );
}

// ==========================================
// Settings & Demo Data & Backup
// ==========================================

export async function getMonthlyBudget(): Promise<number> {
  const store = readStore();
  const parsed = Number(store.settings.monthly_budget);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20000;
}

export async function setMonthlyBudget(budget: number): Promise<void> {
  const store = readStore();
  store.settings.monthly_budget = String(Math.round(budget));
  writeStore(store);
}

export async function seedDemoData(): Promise<void> {
  const store = readStore();
  const makeTs = (daysAgo: number, hh: string, mm: string) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return `${getLocalDateString(d)}T${hh}:${mm}:00`;
  };

  const sampleTx: Array<[number, TransactionType, string, string, string]> = [
    [145, 'expense', 'food', '雞腿便當', makeTs(0, '12', '20')],
    [65, 'expense', 'drink', '冰美式咖啡', makeTs(0, '09', '10')],
    [120, 'expense', 'parking', '嘟嘟房停車費', makeTs(0, '14', '30')],
    [320, 'expense', 'food', '拉麵晚餐', makeTs(1, '19', '15')],
    [1480, 'expense', 'electricity', '台電電費', makeTs(2, '10', '00')],
    [890, 'expense', 'shopping', '手機保護貼與線材', makeTs(2, '15', '30')],
    [55000, 'income', 'inc_salary', '本月薪資', makeTs(3, '09', '00')],
  ];

  for (const [amount, type, category, note, ts] of sampleTx) {
    store.transactions.push({
      id: store.nextId++,
      amount,
      type,
      category,
      note,
      created_at: ts,
      external_id: null,
      source: 'manual',
    });
  }

  const sampleSubs: Array<[string, number, BillingCycle, string, string, string]> = [
    ['iCloud+ 200GB', 90, 'monthly', addDaysToToday(2), '#0284C7', '照片備份'],
    ['Spotify', 149, 'monthly', addDaysToToday(5), '#16A34A', '個人方案'],
    ['ChatGPT Plus', 650, 'monthly', addDaysToToday(12), '#0F766E', '開發與工作助手'],
  ];

  for (const [name, amount, cycle, nextDate, color, note] of sampleSubs) {
    store.subscriptions.push({
      id: store.nextId++,
      name,
      amount,
      cycle,
      next_billing_date: nextDate,
      category: 'subscription',
      color,
      is_active: 1,
      note,
    });
  }

  writeStore(store);
}

export async function clearAllData(): Promise<void> {
  const store = createEmptyStore();
  writeStore(store);
}

export async function exportFullBackupPayload(): Promise<QuickLedgerBackupPayload> {
  const store = readStore();
  return {
    app: 'QuickLedger',
    schemaVersion: 1,
    exportedAt: getLocalISOTimestamp(),
    data: {
      transactions: store.transactions.map((t) => ({
        amount: t.amount,
        type: t.type ?? 'expense',
        category: t.category,
        note: t.note,
        created_at: t.created_at,
        external_id: t.external_id ?? null,
        source: t.source ?? 'manual',
      })),
      subscriptions: store.subscriptions.map((s) => ({
        name: s.name,
        amount: s.amount,
        cycle: s.cycle,
        next_billing_date: s.next_billing_date,
        category: s.category,
        color: s.color,
        is_active: s.is_active,
        note: s.note,
      })),
      loans: store.loans.map((l) => ({
        name: l.name,
        loan_type: l.loan_type,
        principal_total: l.principal_total,
        remaining_principal: l.remaining_principal,
        annual_rate: l.annual_rate,
        monthly_payment: l.monthly_payment,
        total_months: Math.max(l.total_months || 0, l.remaining_months || 0),
        remaining_months: l.remaining_months,
        grace_months_remaining: l.grace_months_remaining ?? 0,
        rate_schedule: normalizeLoanRateSchedule(l.rate_schedule),
        payment_day: l.payment_day,
        remind_days_before: l.remind_days_before ?? 3,
        remind_enabled: l.remind_enabled ?? 1,
        is_active: l.is_active,
        status: l.status ?? (l.is_active === 1 ? 'active' : 'paused'),
        ended_at: l.ended_at ?? '',
        note: l.note,
      })),
      stock_dividends: store.stock_dividends.map((d) => ({
        symbol: d.symbol,
        name: d.name,
        shares: d.shares,
        dividend_per_share: d.dividend_per_share,
        frequency: d.frequency,
        remittance_fee: d.remittance_fee,
        apply_nhi: d.apply_nhi,
        pay_date: d.pay_date,
        note: d.note,
      })),
      dca_plans: store.dca_plans.map((p) => ({
        symbol: p.symbol,
        name: p.name,
        broker: p.broker,
        amount: p.amount,
        fee: p.fee,
        deduct_days: p.deduct_days,
        buy_mode: p.buy_mode ?? 'whole_shares',
        total_shares: p.total_shares ?? 0,
        last_price: p.last_price ?? 0,
        last_price_currency: p.last_price_currency || 'TWD',
        last_price_updated_at: p.last_price_updated_at ?? '',
        total_invested: p.total_invested,
        invested_count: p.invested_count,
        is_active: p.is_active,
        status: p.status ?? (p.is_active === 1 ? 'active' : 'paused'),
        ended_at: p.ended_at ?? '',
        note: p.note,
      })),
      fixed_incomes: store.fixed_incomes.map((f) => ({
        name: f.name,
        income_type: f.income_type,
        amount: f.amount,
        cycle: f.cycle,
        pay_day: f.pay_day,
        start_date: f.start_date,
        end_date: f.end_date ?? '',
        deposit: f.deposit ?? 0,
        received_count: f.received_count ?? 0,
        total_received: f.total_received ?? 0,
        is_active: f.is_active,
        status: f.status ?? (f.is_active === 1 ? 'active' : 'paused'),
        ended_at: f.ended_at ?? '',
        settlement_note: f.settlement_note ?? '',
        note: f.note ?? '',
      })),
      settings: Object.entries(store.settings).map(([key, value]) => ({
        key,
        value,
      })),
    },
  };
}

export async function restoreFullBackupPayload(
  payload: QuickLedgerBackupPayload
): Promise<{
  transactions: number;
  subscriptions: number;
  loans: number;
  dividends: number;
}> {
  const store = createEmptyStore();
  for (const t of payload.data.transactions) {
    store.transactions.push({
      id: store.nextId++,
      amount: t.amount,
      type: (t.type as TransactionType) || 'expense',
      category: t.category || 'other',
      note: t.note || '',
      created_at: t.created_at,
      external_id: t.external_id ?? null,
      source: t.source || 'manual',
    });
  }
  for (const s of payload.data.subscriptions) {
    store.subscriptions.push({
      id: store.nextId++,
      name: s.name,
      amount: s.amount,
      cycle: (s.cycle as BillingCycle) || 'monthly',
      next_billing_date: s.next_billing_date,
      category: s.category || 'subscription',
      color: s.color || '#0F766E',
      is_active: s.is_active ?? 1,
      note: s.note || '',
    });
  }
  for (const l of payload.data.loans) {
    store.loans.push({
      id: store.nextId++,
      name: l.name,
      loan_type: (l.loan_type as LoanType) || 'mortgage',
      principal_total: l.principal_total,
      remaining_principal: l.remaining_principal,
      annual_rate: l.annual_rate ?? 0,
      monthly_payment: l.monthly_payment,
      total_months: Math.max(l.total_months ?? 0, l.remaining_months ?? 12),
      remaining_months: l.remaining_months ?? 12,
      grace_months_remaining: l.grace_months_remaining ?? 0,
      rate_schedule: normalizeLoanRateSchedule(l.rate_schedule),
      payment_day: l.payment_day ?? 15,
      remind_days_before: l.remind_days_before ?? 3,
      remind_enabled: l.remind_enabled ?? 1,
      notification_id: null,
      is_active: l.is_active ?? 1,
      status: (l.status as LoanStatus) || ((l.is_active ?? 1) === 1 ? 'active' : 'paused'),
      ended_at: l.ended_at || '',
      note: l.note || '',
    });
  }
  for (const d of payload.data.stock_dividends) {
    store.stock_dividends.push({
      id: store.nextId++,
      symbol: d.symbol,
      name: d.name,
      shares: Math.max(0, Math.round(d.shares || 0)),
      dividend_per_share: d.dividend_per_share,
      frequency: (d.frequency as DividendFrequency) || 'quarterly',
      remittance_fee: d.remittance_fee ?? 10,
      apply_nhi: d.apply_nhi ?? 1,
      pay_date: d.pay_date || '',
      note: d.note || '',
    });
  }
  for (const p of payload.data.dca_plans ?? []) {
    store.dca_plans.push({
      id: store.nextId++,
      symbol: p.symbol,
      name: p.name,
      broker: p.broker || '',
      amount: p.amount,
      fee: p.fee ?? 1,
      deduct_days: p.deduct_days || '6',
      buy_mode: (p.buy_mode as DcaBuyMode) || 'whole_shares',
      total_shares: p.total_shares ?? 0,
      last_price: p.last_price ?? 0,
      last_price_currency: p.last_price_currency || 'TWD',
      last_price_updated_at: p.last_price_updated_at || '',
      total_invested: p.total_invested ?? 0,
      invested_count: p.invested_count ?? 0,
      is_active: p.is_active ?? 1,
      status: (p.status as DcaStatus) || ((p.is_active ?? 1) === 1 ? 'active' : 'paused'),
      ended_at: p.ended_at || '',
      note: p.note || '',
    });
  }
  for (const fi of payload.data.fixed_incomes ?? []) {
    store.fixed_incomes.push({
      id: store.nextId++,
      name: fi.name,
      income_type: (fi.income_type as FixedIncomeType) || 'rent_house',
      amount: fi.amount,
      cycle: (fi.cycle as FixedIncomeCycle) || 'monthly',
      pay_day: fi.pay_day ?? 5,
      start_date: fi.start_date || getLocalDateString(),
      end_date: fi.end_date || '',
      deposit: fi.deposit ?? 0,
      received_count: fi.received_count ?? 0,
      total_received: fi.total_received ?? 0,
      is_active: fi.is_active ?? 1,
      status:
        (fi.status as FixedIncomeStatus) ||
        ((fi.is_active ?? 1) === 1 ? 'active' : 'paused'),
      ended_at: fi.ended_at || '',
      settlement_note: fi.settlement_note || '',
      note: fi.note || '',
    });
  }
  for (const item of payload.data.settings ?? []) {
    if (item.key) store.settings[item.key] = String(item.value);
  }
  writeStore(store);
  return {
    transactions: store.transactions.length,
    subscriptions: store.subscriptions.length,
    loans: store.loans.length,
    dividends: store.stock_dividends.length,
  };
}
