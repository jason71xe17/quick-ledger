import * as SQLite from 'expo-sqlite';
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

let dbInstance: SQLite.SQLiteDatabase | null = null;

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!dbInstance) {
    dbInstance = await SQLite.openDatabaseAsync('quick_ledger.db');
  }
  return dbInstance;
}

/**
 * 初始化 SQLite 資料表：
 * - transactions: 每筆消費紀錄
 * - subscriptions: 固定訂閱項目
 * - settings: 個人偏好設定（例如每月預算）
 */
export async function initDatabase(): Promise<void> {
  const db = await getDatabase();
  await db.execAsync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount REAL NOT NULL,
      type TEXT NOT NULL DEFAULT 'expense',
      category TEXT NOT NULL,
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      external_id TEXT,
      source TEXT NOT NULL DEFAULT 'manual'
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_created_at
      ON transactions (created_at DESC);

    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      amount REAL NOT NULL,
      cycle TEXT NOT NULL DEFAULT 'monthly',
      next_billing_date TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'subscription',
      color TEXT NOT NULL DEFAULT '#0F766E',
      is_active INTEGER NOT NULL DEFAULT 1,
      note TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      loan_type TEXT NOT NULL DEFAULT 'mortgage',
      principal_total REAL NOT NULL,
      remaining_principal REAL NOT NULL,
      annual_rate REAL NOT NULL DEFAULT 2.1,
      monthly_payment REAL NOT NULL,
      total_months INTEGER NOT NULL DEFAULT 0,
      remaining_months INTEGER NOT NULL DEFAULT 12,
      grace_months_remaining INTEGER NOT NULL DEFAULT 0,
      rate_schedule TEXT NOT NULL DEFAULT '[]',
      payment_day INTEGER NOT NULL DEFAULT 15,
      remind_days_before INTEGER NOT NULL DEFAULT 3,
      remind_enabled INTEGER NOT NULL DEFAULT 1,
      notification_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      ended_at TEXT DEFAULT '',
      note TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS stock_dividends (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      name TEXT NOT NULL,
      lots REAL NOT NULL DEFAULT 0,
      shares INTEGER NOT NULL DEFAULT 0,
      dividend_per_share REAL NOT NULL,
      frequency TEXT NOT NULL DEFAULT 'quarterly',
      remittance_fee REAL NOT NULL DEFAULT 10,
      apply_nhi INTEGER NOT NULL DEFAULT 1,
      pay_date TEXT DEFAULT '',
      note TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS dca_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      name TEXT NOT NULL,
      broker TEXT DEFAULT '',
      amount REAL NOT NULL,
      fee REAL NOT NULL DEFAULT 1,
      deduct_days TEXT NOT NULL DEFAULT '6',
      buy_mode TEXT NOT NULL DEFAULT 'whole_shares',
      total_shares REAL NOT NULL DEFAULT 0,
      last_price REAL NOT NULL DEFAULT 0,
      last_price_currency TEXT NOT NULL DEFAULT 'TWD',
      last_price_updated_at TEXT DEFAULT '',
      total_invested REAL NOT NULL DEFAULT 0,
      invested_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      ended_at TEXT DEFAULT '',
      note TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS fixed_incomes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      income_type TEXT NOT NULL DEFAULT 'rent_house',
      amount REAL NOT NULL,
      cycle TEXT NOT NULL DEFAULT 'monthly',
      pay_day INTEGER NOT NULL DEFAULT 5,
      start_date TEXT NOT NULL,
      end_date TEXT DEFAULT '',
      deposit REAL NOT NULL DEFAULT 0,
      received_count INTEGER NOT NULL DEFAULT 0,
      total_received REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      ended_at TEXT DEFAULT '',
      settlement_note TEXT DEFAULT '',
      note TEXT DEFAULT ''
    );

    INSERT OR IGNORE INTO settings (key, value)
      VALUES ('monthly_budget', '20000');
  `);

  // 相容舊資料庫升級：若尚未有 external_id 欄位則自動補上並建立唯一索引（用於載具 CSV 防重複）
  const columns = await db.getAllAsync<{ name: string }>(
    `PRAGMA table_info(transactions)`
  );
  if (!columns.some((c) => c.name === 'external_id')) {
    await db.execAsync(`ALTER TABLE transactions ADD COLUMN external_id TEXT;`);
  }
  if (!columns.some((c) => c.name === 'source')) {
    await db.execAsync(
      `ALTER TABLE transactions ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';`
    );
  }
  if (!columns.some((c) => c.name === 'type')) {
    await db.execAsync(
      `ALTER TABLE transactions ADD COLUMN type TEXT NOT NULL DEFAULT 'expense';`
    );
  }
  await db.execAsync(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_external_id
      ON transactions (external_id)
      WHERE external_id IS NOT NULL;
  `);

  // 相容升級 loans：補上提醒天數、開關、通知 ID
  const loanCols = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(loans)`);
  if (!loanCols.some((c) => c.name === 'remind_days_before')) {
    await db.execAsync(
      `ALTER TABLE loans ADD COLUMN remind_days_before INTEGER NOT NULL DEFAULT 3;`
    );
  }
  if (!loanCols.some((c) => c.name === 'remind_enabled')) {
    await db.execAsync(
      `ALTER TABLE loans ADD COLUMN remind_enabled INTEGER NOT NULL DEFAULT 1;`
    );
  }
  if (!loanCols.some((c) => c.name === 'notification_id')) {
    await db.execAsync(`ALTER TABLE loans ADD COLUMN notification_id TEXT;`);
  }
  if (!loanCols.some((c) => c.name === 'grace_months_remaining')) {
    await db.execAsync(
      `ALTER TABLE loans ADD COLUMN grace_months_remaining INTEGER NOT NULL DEFAULT 0;`
    );
  }
  if (!loanCols.some((c) => c.name === 'status')) {
    await db.execAsync(
      `ALTER TABLE loans ADD COLUMN status TEXT NOT NULL DEFAULT 'active';`
    );
    await db.execAsync(
      `UPDATE loans SET status = CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END;`
    );
  }
  if (!loanCols.some((c) => c.name === 'ended_at')) {
    await db.execAsync(`ALTER TABLE loans ADD COLUMN ended_at TEXT DEFAULT '';`);
  }
  if (!loanCols.some((c) => c.name === 'total_months')) {
    await db.execAsync(
      `ALTER TABLE loans ADD COLUMN total_months INTEGER NOT NULL DEFAULT 0;`
    );
    await db.execAsync(
      `UPDATE loans SET total_months = remaining_months WHERE total_months <= 0;`
    );
  }
  if (!loanCols.some((c) => c.name === 'rate_schedule')) {
    await db.execAsync(
      `ALTER TABLE loans ADD COLUMN rate_schedule TEXT NOT NULL DEFAULT '[]';`
    );
  }

  // 相容升級 dca_plans：補上 status 與 ended_at
  const dcaCols = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(dca_plans)`);
  if (!dcaCols.some((c) => c.name === 'status')) {
    await db.execAsync(
      `ALTER TABLE dca_plans ADD COLUMN status TEXT NOT NULL DEFAULT 'active';`
    );
    await db.execAsync(
      `UPDATE dca_plans SET status = CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END;`
    );
  }
  if (!dcaCols.some((c) => c.name === 'ended_at')) {
    await db.execAsync(`ALTER TABLE dca_plans ADD COLUMN ended_at TEXT DEFAULT '';`);
  }
  if (!dcaCols.some((c) => c.name === 'buy_mode')) {
    await db.execAsync(
      `ALTER TABLE dca_plans ADD COLUMN buy_mode TEXT NOT NULL DEFAULT 'whole_shares';`
    );
  }
  if (!dcaCols.some((c) => c.name === 'total_shares')) {
    await db.execAsync(
      `ALTER TABLE dca_plans ADD COLUMN total_shares REAL NOT NULL DEFAULT 0;`
    );
  }
  if (!dcaCols.some((c) => c.name === 'last_price')) {
    await db.execAsync(
      `ALTER TABLE dca_plans ADD COLUMN last_price REAL NOT NULL DEFAULT 0;`
    );
  }
  if (!dcaCols.some((c) => c.name === 'last_price_currency')) {
    await db.execAsync(
      `ALTER TABLE dca_plans ADD COLUMN last_price_currency TEXT NOT NULL DEFAULT 'TWD';`
    );
  }
  if (!dcaCols.some((c) => c.name === 'last_price_updated_at')) {
    await db.execAsync(
      `ALTER TABLE dca_plans ADD COLUMN last_price_updated_at TEXT DEFAULT '';`
    );
  }

  // 相容升級 stock_dividends：補上 shares 股數欄位並將舊 lots 轉換為 shares
  const divCols = await db.getAllAsync<{ name: string }>(
    `PRAGMA table_info(stock_dividends)`
  );
  if (!divCols.some((c) => c.name === 'shares')) {
    await db.execAsync(
      `ALTER TABLE stock_dividends ADD COLUMN shares INTEGER NOT NULL DEFAULT 0;`
    );
    await db.execAsync(
      `UPDATE stock_dividends SET shares = CAST(ROUND(lots * 1000) AS INTEGER) WHERE shares = 0 AND lots > 0;`
    );
  }
}

// ==========================================
// Transactions (記帳 CRUD & SQL 統計)
// ==========================================

export async function addTransaction(
  amount: number,
  category: string,
  note: string = '',
  createdAt?: string,
  externalId?: string,
  source: string = 'manual',
  type: TransactionType = 'expense'
): Promise<number> {
  const db = await getDatabase();
  const ts = createdAt ?? getLocalISOTimestamp();
  const result = await db.runAsync(
    `INSERT INTO transactions (amount, type, category, note, created_at, external_id, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    amount,
    type,
    category,
    note.trim(),
    ts,
    externalId ?? null,
    source
  );
  return result.lastInsertRowId;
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

/**
 * 多來源自動匯入專用（Apple Pay / 簡訊 / Email）：
 * 1. 先比對 external_id 精準去重
 * 2. 再比對 SQL 前後 ±10 分鐘內相同金額的自動紀錄，智慧合併來源並優先保留具體商家名稱
 */
export async function upsertAutoTransaction(input: {
  amount: number;
  category: string;
  note: string;
  source: string;
  createdAt?: string;
  externalId?: string;
  windowMinutes?: number;
}): Promise<AutoUpsertResult> {
  const db = await getDatabase();
  const ts = input.createdAt ?? getLocalISOTimestamp();
  const windowSec = (input.windowMinutes ?? 10) * 60;
  const incomingNote = input.note.trim();

  // 第一層：精準唯一鍵去重
  if (input.externalId) {
    const exact = await db.getFirstAsync<Transaction>(
      `SELECT id, amount, category, note, created_at, source
       FROM transactions
       WHERE external_id = ?`,
      input.externalId
    );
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

  // 第二層：SQL 時間窗（前後 ±10 分鐘）同金額模糊去重 + 智慧補齊商家名稱
  const candidates = await db.getAllAsync<Transaction>(
    `SELECT id, amount, category, note, created_at, source
     FROM transactions
     WHERE amount = ?
       AND source != 'manual'
       AND ABS(strftime('%s', created_at) - strftime('%s', ?)) <= ?
     ORDER BY ABS(strftime('%s', created_at) - strftime('%s', ?)) ASC
     LIMIT 5`,
    input.amount,
    ts,
    windowSec,
    ts
  );

  for (const existing of candidates) {
    if (areClearlyDifferentMerchants(existing.note, incomingNote)) {
      continue;
    }

    // 智慧保留資訊更完整的商家名稱與分類
    const shouldUpgradeNote =
      isGenericNote(existing.note) && !isGenericNote(incomingNote);
    const finalNote = shouldUpgradeNote ? incomingNote : existing.note;
    const finalCategory = shouldUpgradeNote
      ? input.category
      : existing.category === 'other' && input.category !== 'other'
        ? input.category
        : existing.category;
    const mergedSource = mergeSourceTags(existing.source ?? 'auto', input.source);

    await db.runAsync(
      `UPDATE transactions
       SET note = ?,
           category = ?,
           source = ?,
           external_id = COALESCE(external_id, ?)
       WHERE id = ?`,
      finalNote,
      finalCategory,
      mergedSource,
      input.externalId ?? null,
      existing.id
    );

    return {
      status: 'merged',
      id: existing.id,
      note: finalNote,
      category: finalCategory,
      source: mergedSource,
    };
  }

  // 無重複：寫入新紀錄
  const id = await addTransaction(
    input.amount,
    input.category,
    incomingNote,
    ts,
    input.externalId,
    input.source
  );
  return {
    status: 'inserted',
    id,
    note: incomingNote,
    category: input.category,
    source: input.source,
  };
}

/**
 * 批次匯入外部交易（如財政部載具 CSV），透過 SQL UNIQUE INDEX (external_id) 自動防重複
 */
export async function importTransactionsBatch(
  items: Array<{
    amount: number;
    category: string;
    note: string;
    createdAt: string;
    externalId: string;
  }>
): Promise<{ inserted: number; duplicates: number }> {
  const db = await getDatabase();
  let inserted = 0;
  let duplicates = 0;

  await db.withTransactionAsync(async () => {
    for (const item of items) {
      const res = await db.runAsync(
        `INSERT OR IGNORE INTO transactions (amount, category, note, created_at, external_id, source)
         VALUES (?, ?, ?, ?, ?, 'csv')`,
        item.amount,
        item.category,
        item.note.trim(),
        item.createdAt,
        item.externalId
      );
      if (res.changes > 0) {
        inserted++;
      } else {
        duplicates++;
      }
    }
  });

  return { inserted, duplicates };
}

export async function deleteTransaction(id: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM transactions WHERE id = ?`, id);
}

export async function getRecentTransactions(limit: number = 60): Promise<Transaction[]> {
  const db = await getDatabase();
  return db.getAllAsync<Transaction>(
    `SELECT id, amount, COALESCE(type, 'expense') AS type, category, note, created_at, source
     FROM transactions
     ORDER BY created_at DESC, id DESC
     LIMIT ?`,
    limit
  );
}

export async function getTransactionsForMonth(
  yearMonth: string
): Promise<Transaction[]> {
  const db = await getDatabase();
  return db.getAllAsync<Transaction>(
    `SELECT id, amount, COALESCE(type, 'expense') AS type, category, note, created_at, source
     FROM transactions
     WHERE substr(created_at, 1, 7) = ?
     ORDER BY created_at DESC, id DESC`,
    yearMonth
  );
}

export async function getMonthTotal(
  yearMonth: string,
  type: TransactionType = 'expense'
): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ total: number | null }>(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM transactions
     WHERE substr(created_at, 1, 7) = ?
       AND COALESCE(type, 'expense') = ?`,
    yearMonth,
    type
  );
  return row?.total ?? 0;
}

export async function getTodayTotal(
  type: TransactionType = 'expense'
): Promise<number> {
  const db = await getDatabase();
  const today = getLocalDateString();
  const row = await db.getFirstAsync<{ total: number | null }>(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM transactions
     WHERE substr(created_at, 1, 10) = ?
       AND COALESCE(type, 'expense') = ?`,
    today,
    type
  );
  return row?.total ?? 0;
}

export async function getCategorySummaryForMonth(
  yearMonth: string,
  type: TransactionType = 'expense'
): Promise<CategorySummary[]> {
  const db = await getDatabase();
  return db.getAllAsync<CategorySummary>(
    `SELECT category,
            COALESCE(SUM(amount), 0) AS total,
            COUNT(*) AS count
     FROM transactions
     WHERE substr(created_at, 1, 7) = ?
       AND COALESCE(type, 'expense') = ?
     GROUP BY category
     ORDER BY total DESC`,
    yearMonth,
    type
  );
}

export async function getDailyTotalsSince(startDate: string): Promise<DailyTotal[]> {
  const db = await getDatabase();
  return db.getAllAsync<DailyTotal>(
    `SELECT substr(created_at, 1, 10) AS day,
            COALESCE(SUM(amount), 0) AS total
     FROM transactions
     WHERE substr(created_at, 1, 10) >= ?
       AND COALESCE(type, 'expense') = 'expense'
     GROUP BY substr(created_at, 1, 10)
     ORDER BY day ASC`,
    startDate
  );
}

export async function getTableCounts(): Promise<{
  transactions: number;
  subscriptions: number;
  loans: number;
  dividends: number;
  dcaPlans: number;
}> {
  const db = await getDatabase();
  const [txRow, subRow, loanRow, divRow, dcaRow] = await Promise.all([
    db.getFirstAsync<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM transactions`),
    db.getFirstAsync<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM subscriptions`),
    db.getFirstAsync<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM loans`),
    db.getFirstAsync<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM stock_dividends`),
    db.getFirstAsync<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM dca_plans`),
  ]);
  return {
    transactions: txRow?.cnt ?? 0,
    subscriptions: subRow?.cnt ?? 0,
    loans: loanRow?.cnt ?? 0,
    dividends: divRow?.cnt ?? 0,
    dcaPlans: dcaRow?.cnt ?? 0,
  };
}

// ==========================================
// Subscriptions (訂閱管家 CRUD)
// ==========================================

export async function getAllSubscriptions(): Promise<Subscription[]> {
  const db = await getDatabase();
  return db.getAllAsync<Subscription>(
    `SELECT id, name, amount, cycle, next_billing_date, category, color, is_active, note
     FROM subscriptions
     ORDER BY is_active DESC, next_billing_date ASC`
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
  const db = await getDatabase();
  const result = await db.runAsync(
    `INSERT INTO subscriptions (name, amount, cycle, next_billing_date, category, color, is_active, note)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    input.name.trim(),
    input.amount,
    input.cycle,
    input.next_billing_date,
    input.category ?? 'subscription',
    input.color ?? '#0F766E',
    (input.note ?? '').trim()
  );
  return result.lastInsertRowId;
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
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE subscriptions
     SET name = ?, amount = ?, cycle = ?, next_billing_date = ?, color = ?, note = ?
     WHERE id = ?`,
    input.name.trim(),
    input.amount,
    input.cycle,
    input.next_billing_date,
    input.color,
    input.note.trim(),
    id
  );
}

export async function toggleSubscriptionActive(
  id: number,
  isActive: boolean
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE subscriptions SET is_active = ? WHERE id = ?`,
    isActive ? 1 : 0,
    id
  );
}

export async function deleteSubscription(id: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM subscriptions WHERE id = ?`, id);
}

/**
 * 一鍵把訂閱計入今日支出，並自動將下次扣款日順延一個週期（月/年）
 */
export async function logSubscriptionCharge(sub: Subscription): Promise<string> {
  const db = await getDatabase();
  const nextDate = advanceBillingDate(sub.next_billing_date, sub.cycle);
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO transactions (amount, category, note, created_at)
       VALUES (?, ?, ?, ?)`,
      sub.amount,
      'subscription',
      `${sub.name} (${sub.cycle === 'yearly' ? '年繳' : '月繳'})`,
      getLocalISOTimestamp()
    );
    await db.runAsync(
      `UPDATE subscriptions SET next_billing_date = ? WHERE id = ?`,
      nextDate,
      sub.id
    );
  });
  return nextDate;
}

export async function getMonthlySubscriptionEquivalent(): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ monthly_total: number | null }>(
    `SELECT COALESCE(
        SUM(CASE WHEN cycle = 'yearly' THEN amount / 12.0 ELSE amount END),
        0
      ) AS monthly_total
     FROM subscriptions
     WHERE is_active = 1`
  );
  return row?.monthly_total ?? 0;
}

// ==========================================
// Loans (房貸 / 信貸 / 車貸管理)
// ==========================================

export async function getAllLoans(): Promise<Loan[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<
    Omit<Loan, 'rate_schedule'> & { rate_schedule?: string | null }
  >(
    `SELECT id, name, loan_type, principal_total, remaining_principal,
            annual_rate, monthly_payment,
            CASE WHEN COALESCE(total_months, 0) >= remaining_months THEN total_months ELSE remaining_months END AS total_months,
            remaining_months,
            COALESCE(grace_months_remaining, 0) AS grace_months_remaining,
            COALESCE(rate_schedule, '[]') AS rate_schedule,
            payment_day, remind_days_before, remind_enabled, notification_id,
            is_active,
            COALESCE(status, CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END) AS status,
            COALESCE(ended_at, '') AS ended_at,
            note
     FROM loans
     ORDER BY is_active DESC, payment_day ASC, id DESC`
  );
  return rows.map((row) => ({
    ...row,
    total_months: Math.max(row.total_months || 0, row.remaining_months || 0),
    rate_schedule: normalizeLoanRateSchedule(row.rate_schedule),
  }));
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
  const db = await getDatabase();
  const totalMonths = Math.max(
    Math.round(input.total_months || 0),
    Math.round(input.remaining_months || 1)
  );
  const scheduleJson = JSON.stringify(
    normalizeLoanRateSchedule(input.rate_schedule)
  );
  const result = await db.runAsync(
    `INSERT INTO loans (
       name, loan_type, principal_total, remaining_principal,
       annual_rate, monthly_payment, total_months, remaining_months,
       grace_months_remaining, rate_schedule, payment_day,
       remind_days_before, remind_enabled, notification_id, is_active, note
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    input.name.trim(),
    input.loan_type,
    input.principal_total,
    input.remaining_principal,
    input.annual_rate,
    input.monthly_payment,
    totalMonths,
    input.remaining_months,
    Math.max(0, Math.round(input.grace_months_remaining)),
    scheduleJson,
    input.payment_day,
    input.remind_days_before,
    input.remind_enabled ? 1 : 0,
    input.notification_id ?? null,
    (input.note ?? '').trim()
  );
  return result.lastInsertRowId;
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
  const db = await getDatabase();
  const totalMonths = Math.max(
    Math.round(input.total_months || 0),
    Math.round(input.remaining_months || 1)
  );
  if (input.rate_schedule !== undefined) {
    const scheduleJson = JSON.stringify(
      normalizeLoanRateSchedule(input.rate_schedule)
    );
    await db.runAsync(
      `UPDATE loans
       SET name = ?, loan_type = ?, principal_total = ?, remaining_principal = ?,
           annual_rate = ?, monthly_payment = ?, total_months = ?, remaining_months = ?,
           grace_months_remaining = ?, rate_schedule = ?, payment_day = ?,
           remind_days_before = ?, remind_enabled = ?, notification_id = ?, note = ?
       WHERE id = ?`,
      input.name.trim(),
      input.loan_type,
      input.principal_total,
      input.remaining_principal,
      input.annual_rate,
      input.monthly_payment,
      totalMonths,
      input.remaining_months,
      Math.max(0, Math.round(input.grace_months_remaining)),
      scheduleJson,
      input.payment_day,
      input.remind_days_before,
      input.remind_enabled ? 1 : 0,
      input.notification_id ?? null,
      input.note.trim(),
      id
    );
  } else {
    await db.runAsync(
      `UPDATE loans
       SET name = ?, loan_type = ?, principal_total = ?, remaining_principal = ?,
           annual_rate = ?, monthly_payment = ?, total_months = ?, remaining_months = ?,
           grace_months_remaining = ?, payment_day = ?,
           remind_days_before = ?, remind_enabled = ?, notification_id = ?, note = ?
       WHERE id = ?`,
      input.name.trim(),
      input.loan_type,
      input.principal_total,
      input.remaining_principal,
      input.annual_rate,
      input.monthly_payment,
      totalMonths,
      input.remaining_months,
      Math.max(0, Math.round(input.grace_months_remaining)),
      input.payment_day,
      input.remind_days_before,
      input.remind_enabled ? 1 : 0,
      input.notification_id ?? null,
      input.note.trim(),
      id
    );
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
  const db = await getDatabase();
  const normalized = normalizeLoanRateSchedule(input.rate_schedule);
  const scheduleJson = JSON.stringify(normalized);
  if (input.annual_rate !== undefined && input.monthly_payment !== undefined) {
    await db.runAsync(
      `UPDATE loans
       SET total_months = ?, rate_schedule = ?, annual_rate = ?, monthly_payment = ?
       WHERE id = ?`,
      Math.max(1, Math.round(input.total_months)),
      scheduleJson,
      input.annual_rate,
      Math.round(input.monthly_payment),
      id
    );
  } else {
    await db.runAsync(
      `UPDATE loans
       SET total_months = ?, rate_schedule = ?
       WHERE id = ?`,
      Math.max(1, Math.round(input.total_months)),
      scheduleJson,
      id
    );
  }
}

export async function setLoanNotificationId(
  id: number,
  notificationId: string | null
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE loans SET notification_id = ? WHERE id = ?`,
    notificationId,
    id
  );
}

export async function toggleLoanActive(id: number, isActive: boolean): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE loans SET is_active = ?, status = ? WHERE id = ?`,
    isActive ? 1 : 0,
    isActive ? 'active' : 'paused',
    id
  );
}

export async function archiveLoanStatus(
  id: number,
  status: Extract<LoanStatus, 'paid_off' | 'refinanced'>
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE loans
     SET is_active = 0,
         status = ?,
         ended_at = ?,
         notification_id = NULL,
         remind_enabled = 0,
         remaining_principal = CASE WHEN ? = 'paid_off' THEN 0 ELSE remaining_principal END,
         remaining_months = CASE WHEN ? = 'paid_off' THEN 0 ELSE remaining_months END
     WHERE id = ?`,
    status,
    getLocalDateString(),
    status,
    status,
    id
  );
}

export async function deleteLoan(id: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM loans WHERE id = ?`, id);
}

/**
 * 一鍵計入本月貸款還款：寫入支出表，並依本息攤還自動扣減剩餘本金與剩餘期數
 */
export async function logLoanPayment(loan: Loan): Promise<{
  principalPart: number;
  interestPart: number;
  nextPrincipal: number;
  graceEnded: boolean;
  rateAdjusted: boolean;
  nextAnnualRate: number;
  nextMonthlyPayment: number;
}> {
  const db = await getDatabase();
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

  // 檢查下一期是否命中多段機動利率排程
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

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO transactions (amount, type, category, note, created_at, source)
       VALUES (?, 'expense', 'loan', ?, ?, 'loan')`,
      loan.monthly_payment,
      noteText,
      getLocalISOTimestamp()
    );
    await db.runAsync(
      `UPDATE loans
       SET remaining_principal = ?,
           remaining_months = ?,
           grace_months_remaining = ?,
           annual_rate = ?,
           monthly_payment = ?
       WHERE id = ?`,
      split.nextPrincipal,
      nextMonths,
      nextGrace,
      nextAnnualRate,
      nextMonthlyPayment,
      loan.id
    );
  });

  return {
    ...split,
    graceEnded,
    rateAdjusted,
    nextAnnualRate,
    nextMonthlyPayment,
  };
}

export async function getMonthlyLoanTotal(): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ total: number | null }>(
    `SELECT COALESCE(SUM(monthly_payment), 0) AS total
     FROM loans
     WHERE is_active = 1 AND COALESCE(status, 'active') = 'active'`
  );
  return row?.total ?? 0;
}

// ==========================================
// Stock Dividends (股票配息與實領淨額管理)
// ==========================================

export async function getAllStockDividends(): Promise<StockDividend[]> {
  const db = await getDatabase();
  return db.getAllAsync<StockDividend>(
    `SELECT id, symbol, name,
            CASE WHEN shares > 0 THEN shares ELSE CAST(ROUND(lots * 1000) AS INTEGER) END AS shares,
            dividend_per_share, frequency,
            remittance_fee, apply_nhi, pay_date, note
     FROM stock_dividends
     ORDER BY symbol ASC, id DESC`
  );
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
  const db = await getDatabase();
  const shares = Math.max(0, Math.round(input.shares));
  const result = await db.runAsync(
    `INSERT INTO stock_dividends (
       symbol, name, lots, shares, dividend_per_share, frequency,
       remittance_fee, apply_nhi, pay_date, note
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.symbol.trim().toUpperCase(),
    input.name.trim(),
    shares / 1000,
    shares,
    input.dividend_per_share,
    input.frequency,
    input.remittance_fee,
    input.apply_nhi ? 1 : 0,
    (input.pay_date ?? '').trim(),
    (input.note ?? '').trim()
  );
  return result.lastInsertRowId;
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
  const db = await getDatabase();
  const shares = Math.max(0, Math.round(input.shares));
  await db.runAsync(
    `UPDATE stock_dividends
     SET symbol = ?, name = ?, lots = ?, shares = ?, dividend_per_share = ?,
         frequency = ?, remittance_fee = ?, apply_nhi = ?, pay_date = ?, note = ?
     WHERE id = ?`,
    input.symbol.trim().toUpperCase(),
    input.name.trim(),
    shares / 1000,
    shares,
    input.dividend_per_share,
    input.frequency,
    input.remittance_fee,
    input.apply_nhi ? 1 : 0,
    input.pay_date.trim(),
    input.note.trim(),
    id
  );
}

export async function deleteStockDividend(id: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM stock_dividends WHERE id = ?`, id);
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
  const db = await getDatabase();
  return db.getAllAsync<DcaPlan>(
    `SELECT id, symbol, name, broker, amount, fee, deduct_days,
            COALESCE(buy_mode, 'whole_shares') AS buy_mode,
            COALESCE(total_shares, 0) AS total_shares,
            COALESCE(last_price, 0) AS last_price,
            COALESCE(last_price_currency, 'TWD') AS last_price_currency,
            COALESCE(last_price_updated_at, '') AS last_price_updated_at,
            total_invested, invested_count, is_active,
            COALESCE(status, CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END) AS status,
            COALESCE(ended_at, '') AS ended_at,
            note
     FROM dca_plans
     ORDER BY is_active DESC, symbol ASC, id DESC`
  );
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
  const db = await getDatabase();
  const result = await db.runAsync(
    `INSERT INTO dca_plans (
       symbol, name, broker, amount, fee, deduct_days,
       buy_mode, total_shares, last_price, last_price_currency, last_price_updated_at,
       total_invested, invested_count, is_active, note
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    input.symbol.trim().toUpperCase(),
    input.name.trim(),
    (input.broker ?? '').trim(),
    input.amount,
    Math.max(0, Math.round(input.fee ?? 1)),
    input.deduct_days.trim() || '6',
    input.buy_mode ?? 'whole_shares',
    Math.max(0, Number(input.total_shares ?? 0) || 0),
    Math.max(0, Number(input.last_price ?? 0) || 0),
    (input.last_price_currency ?? 'TWD').trim() || 'TWD',
    (input.last_price_updated_at ?? '').trim(),
    Math.max(0, Math.round(input.total_invested ?? 0)),
    Math.max(0, Math.round(input.invested_count ?? 0)),
    (input.note ?? '').trim()
  );
  return result.lastInsertRowId;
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
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE dca_plans
     SET symbol = ?, name = ?, broker = ?, amount = ?, fee = ?,
         deduct_days = ?, buy_mode = ?, total_shares = ?,
         last_price = ?, last_price_currency = ?, last_price_updated_at = ?,
         total_invested = ?, invested_count = ?, note = ?
     WHERE id = ?`,
    input.symbol.trim().toUpperCase(),
    input.name.trim(),
    input.broker.trim(),
    input.amount,
    Math.max(0, Math.round(input.fee)),
    input.deduct_days.trim() || '6',
    input.buy_mode ?? 'whole_shares',
    Math.max(0, Number(input.total_shares ?? 0) || 0),
    Math.max(0, Number(input.last_price ?? 0) || 0),
    (input.last_price_currency ?? 'TWD').trim() || 'TWD',
    (input.last_price_updated_at ?? '').trim(),
    Math.max(0, Math.round(input.total_invested)),
    Math.max(0, Math.round(input.invested_count)),
    input.note.trim(),
    id
  );
}

export async function updateDcaPlanPrice(
  id: number,
  input: {
    last_price: number;
    last_price_currency?: string;
    last_price_updated_at?: string;
  }
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE dca_plans
     SET last_price = ?, last_price_currency = ?, last_price_updated_at = ?
     WHERE id = ?`,
    Math.max(0, Number(input.last_price) || 0),
    (input.last_price_currency ?? 'TWD').trim() || 'TWD',
    (input.last_price_updated_at ?? getLocalISOTimestamp()).trim(),
    id
  );
}

export async function toggleDcaPlanActive(
  id: number,
  isActive: boolean
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE dca_plans SET is_active = ?, status = ?, ended_at = ? WHERE id = ?`,
    isActive ? 1 : 0,
    isActive ? 'active' : 'paused',
    isActive ? '' : getLocalDateString(),
    id
  );
}

export async function setDcaPlanStatus(
  id: number,
  status: DcaStatus
): Promise<void> {
  const db = await getDatabase();
  const isActive = status === 'active' ? 1 : 0;
  await db.runAsync(
    `UPDATE dca_plans SET is_active = ?, status = ?, ended_at = ? WHERE id = ?`,
    isActive,
    status,
    status === 'stopped' ? getLocalDateString() : '',
    id
  );
}

export async function deleteDcaPlan(id: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM dca_plans WHERE id = ?`, id);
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
  const db = await getDatabase();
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

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO transactions (amount, type, category, note, created_at, source)
       VALUES (?, 'expense', 'investment', ?, ?, 'dca')`,
      totalOut,
      `定期定額 ${plan.symbol} ${plan.name}${detailText}`,
      getLocalISOTimestamp()
    );
    await db.runAsync(
      `UPDATE dca_plans
       SET total_invested = total_invested + ?,
           invested_count = invested_count + 1,
           total_shares = COALESCE(total_shares, 0) + ?,
           last_price = CASE WHEN ? > 0 THEN ? ELSE last_price END,
           last_price_updated_at = CASE WHEN ? > 0 THEN ? ELSE last_price_updated_at END
       WHERE id = ?`,
      actualStockCost,
      sharesBought,
      execPrice,
      execPrice,
      execPrice,
      getLocalISOTimestamp(),
      plan.id
    );
  });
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
  const db = await getDatabase();
  return db.getAllAsync<FixedIncome>(
    `SELECT id, name, income_type, amount, cycle, pay_day,
            start_date, COALESCE(end_date, '') AS end_date,
            COALESCE(deposit, 0) AS deposit,
            COALESCE(received_count, 0) AS received_count,
            COALESCE(total_received, 0) AS total_received,
            is_active,
            COALESCE(status, CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END) AS status,
            COALESCE(ended_at, '') AS ended_at,
            COALESCE(settlement_note, '') AS settlement_note,
            COALESCE(note, '') AS note
     FROM fixed_incomes
     ORDER BY is_active DESC, pay_day ASC, id DESC`
  );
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
  const db = await getDatabase();
  const result = await db.runAsync(
    `INSERT INTO fixed_incomes (
       name, income_type, amount, cycle, pay_day,
       start_date, end_date, deposit, received_count, total_received,
       is_active, status, ended_at, settlement_note, note
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', '', '', ?)`,
    input.name.trim(),
    input.income_type,
    Math.round(input.amount),
    input.cycle,
    Math.min(31, Math.max(1, Math.round(input.pay_day || 5))),
    input.start_date || getLocalDateString(),
    (input.end_date ?? '').trim(),
    Math.max(0, Math.round(input.deposit ?? 0)),
    Math.max(0, Math.round(input.received_count ?? 0)),
    Math.max(0, Math.round(input.total_received ?? 0)),
    (input.note ?? '').trim()
  );
  return result.lastInsertRowId;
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
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE fixed_incomes
     SET name = ?, income_type = ?, amount = ?, cycle = ?, pay_day = ?,
         start_date = ?, end_date = ?, deposit = ?,
         received_count = ?, total_received = ?, note = ?
     WHERE id = ?`,
    input.name.trim(),
    input.income_type,
    Math.round(input.amount),
    input.cycle,
    Math.min(31, Math.max(1, Math.round(input.pay_day || 5))),
    input.start_date || getLocalDateString(),
    input.end_date.trim(),
    Math.max(0, Math.round(input.deposit)),
    Math.max(0, Math.round(input.received_count)),
    Math.max(0, Math.round(input.total_received)),
    input.note.trim(),
    id
  );
}

export async function toggleFixedIncomeActive(
  id: number,
  isActive: boolean
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE fixed_incomes SET is_active = ?, status = ? WHERE id = ?`,
    isActive ? 1 : 0,
    isActive ? 'active' : 'paused',
    id
  );
}

export async function deleteFixedIncome(id: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM fixed_incomes WHERE id = ?`, id);
}

export async function logFixedIncomeReceipt(item: FixedIncome): Promise<void> {
  const db = await getDatabase();
  const amt = Math.round(item.amount);
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO transactions (amount, type, category, note, created_at, source)
       VALUES (?, 'income', 'inc_other', ?, ?, 'fixed_income')`,
      amt,
      `${item.name}（收租／固定入帳）`,
      getLocalISOTimestamp()
    );
    await db.runAsync(
      `UPDATE fixed_incomes
       SET received_count = received_count + 1,
           total_received = total_received + ?
       WHERE id = ?`,
      amt,
      item.id
    );
  });
}

export async function renewFixedIncome(
  id: number,
  nextEndDate: string,
  nextAmount: number
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE fixed_incomes
     SET end_date = ?, amount = ?, is_active = 1, status = 'active', ended_at = ''
     WHERE id = ?`,
    nextEndDate.trim(),
    Math.round(nextAmount),
    id
  );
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
  const db = await getDatabase();
  const extraIncome = Math.max(
    0,
    Math.round(options.penaltyAmount + options.proratedAmount)
  );
  await db.withTransactionAsync(async () => {
    if (options.logSettlementIncome && extraIncome > 0) {
      await db.runAsync(
        `INSERT INTO transactions (amount, type, category, note, created_at, source)
         VALUES (?, 'income', 'inc_other', ?, ?, 'fixed_income')`,
        extraIncome,
        `${item.name}（${options.status === 'terminated_early' ? '提早解約結算' : '租約到期尾款'}）`,
        getLocalISOTimestamp()
      );
    }
    await db.runAsync(
      `UPDATE fixed_incomes
       SET is_active = 0,
           status = ?,
           ended_at = ?,
           total_received = total_received + ?,
           settlement_note = ?
       WHERE id = ?`,
      options.status,
      options.endedAt || getLocalDateString(),
      extraIncome,
      options.settlementNote.trim(),
      item.id
    );
  });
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
// Settings (預算設定)
// ==========================================

export async function getMonthlyBudget(): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'monthly_budget'`
  );
  const parsed = Number(row?.value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20000;
}

export async function setMonthlyBudget(budget: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO settings (key, value) VALUES ('monthly_budget', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    String(Math.round(budget))
  );
}

// ==========================================
// Demo Data Helpers (一鍵體驗 / 清空)
// ==========================================

export async function seedDemoData(): Promise<void> {
  const db = await getDatabase();
  const makeTs = (daysAgo: number, hh: string, mm: string) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return `${getLocalDateString(d)}T${hh}:${mm}:00`;
  };

  await db.withTransactionAsync(async () => {
    const sampleTx: Array<[number, string, string, string]> = [
      [145, 'food', '雞腿便當', makeTs(0, '12', '20')],
      [65, 'drink', '冰美式咖啡', makeTs(0, '09', '10')],
      [40, 'transport', '捷運通勤', makeTs(0, '08', '35')],
      [320, 'food', '拉麵晚餐', makeTs(1, '19', '15')],
      [180, 'daily', '日用品補貨', makeTs(1, '20', '40')],
      [890, 'shopping', '手機保護貼與線材', makeTs(2, '15', '30')],
      [120, 'food', '早午餐三明治', makeTs(3, '10', '05')],
      [250, 'entertainment', '電影票', makeTs(4, '21', '00')],
      [95, 'drink', '手搖飲料', makeTs(5, '15', '20')],
      [480, 'food', '朋友聚餐', makeTs(6, '18', '50')],
    ];

    for (const [amount, category, note, ts] of sampleTx) {
      await db.runAsync(
        `INSERT INTO transactions (amount, category, note, created_at)
         VALUES (?, ?, ?, ?)`,
        amount,
        category,
        note,
        ts
      );
    }

    const sampleSubs: Array<[string, number, BillingCycle, string, string, string]> = [
      ['iCloud+ 200GB', 90, 'monthly', addDaysToToday(2), '#0284C7', '照片備份'],
      ['Spotify', 149, 'monthly', addDaysToToday(5), '#16A34A', '個人方案'],
      ['ChatGPT Plus', 650, 'monthly', addDaysToToday(12), '#0F766E', '開發與工作助手'],
      ['YouTube Premium', 199, 'monthly', addDaysToToday(19), '#DC2626', '無廣告'],
      ['AppleCare / 雲端年費', 1800, 'yearly', addDaysToToday(45), '#4F46E5', '年度續約'],
    ];

    for (const [name, amount, cycle, nextDate, color, note] of sampleSubs) {
      await db.runAsync(
        `INSERT INTO subscriptions (name, amount, cycle, next_billing_date, category, color, is_active, note)
         VALUES (?, ?, ?, ?, 'subscription', ?, 1, ?)`,
        name,
        amount,
        cycle,
        nextDate,
        color,
        note
      );
    }
  });
}

export async function clearAllData(): Promise<void> {
  const db = await getDatabase();
  await db.execAsync(`
    DELETE FROM transactions;
    DELETE FROM subscriptions;
    DELETE FROM loans;
    DELETE FROM stock_dividends;
    DELETE FROM dca_plans;
    DELETE FROM fixed_incomes;
  `);
}

// ==========================================
// Full JSON Backup & Restore (換手機不遺失)
// ==========================================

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

export async function exportFullBackupPayload(): Promise<QuickLedgerBackupPayload> {
  const db = await getDatabase();
  const [
    transactions,
    subscriptions,
    loans,
    stock_dividends,
    dca_plans,
    fixed_incomes,
    settings,
  ] = await Promise.all([
      db.getAllAsync<{
        amount: number;
        type: string;
        category: string;
        note: string;
        created_at: string;
        external_id: string | null;
        source: string;
      }>(
        `SELECT amount, COALESCE(type, 'expense') AS type, category, note,
                created_at, external_id, COALESCE(source, 'manual') AS source
         FROM transactions ORDER BY id ASC`
      ),
      db.getAllAsync<{
        name: string;
        amount: number;
        cycle: string;
        next_billing_date: string;
        category: string;
        color: string;
        is_active: number;
        note: string;
      }>(
        `SELECT name, amount, cycle, next_billing_date, category, color, is_active, note
         FROM subscriptions ORDER BY id ASC`
      ),
      db.getAllAsync<{
        name: string;
        loan_type: string;
        principal_total: number;
        remaining_principal: number;
        annual_rate: number;
        monthly_payment: number;
        total_months: number;
        remaining_months: number;
        grace_months_remaining: number;
        rate_schedule: string;
        payment_day: number;
        remind_days_before: number;
        remind_enabled: number;
        is_active: number;
        status: string;
        ended_at: string;
        note: string;
      }>(
        `SELECT name, loan_type, principal_total, remaining_principal, annual_rate,
                monthly_payment,
                CASE WHEN COALESCE(total_months, 0) >= remaining_months THEN total_months ELSE remaining_months END AS total_months,
                remaining_months,
                COALESCE(grace_months_remaining, 0) AS grace_months_remaining,
                COALESCE(rate_schedule, '[]') AS rate_schedule,
                payment_day,
                COALESCE(remind_days_before, 3) AS remind_days_before,
                COALESCE(remind_enabled, 1) AS remind_enabled,
                is_active,
                COALESCE(status, CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END) AS status,
                COALESCE(ended_at, '') AS ended_at,
                note
         FROM loans ORDER BY id ASC`
      ),
      db.getAllAsync<{
        symbol: string;
        name: string;
        shares: number;
        dividend_per_share: number;
        frequency: string;
        remittance_fee: number;
        apply_nhi: number;
        pay_date: string;
        note: string;
      }>(
        `SELECT symbol, name,
                CASE WHEN shares > 0 THEN shares ELSE CAST(ROUND(lots * 1000) AS INTEGER) END AS shares,
                dividend_per_share, frequency, remittance_fee, apply_nhi, pay_date, note
         FROM stock_dividends ORDER BY id ASC`
      ),
      db.getAllAsync<{
        symbol: string;
        name: string;
        broker: string;
        amount: number;
        fee: number;
        deduct_days: string;
        buy_mode: string;
        total_shares: number;
        last_price: number;
        last_price_currency: string;
        last_price_updated_at: string;
        total_invested: number;
        invested_count: number;
        is_active: number;
        status: string;
        ended_at: string;
        note: string;
      }>(
        `SELECT symbol, name, broker, amount, fee, deduct_days,
                COALESCE(buy_mode, 'whole_shares') AS buy_mode,
                COALESCE(total_shares, 0) AS total_shares,
                COALESCE(last_price, 0) AS last_price,
                COALESCE(last_price_currency, 'TWD') AS last_price_currency,
                COALESCE(last_price_updated_at, '') AS last_price_updated_at,
                total_invested, invested_count, is_active,
                COALESCE(status, CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END) AS status,
                COALESCE(ended_at, '') AS ended_at,
                note
         FROM dca_plans ORDER BY id ASC`
      ),
      db.getAllAsync<{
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
        status: string;
        ended_at: string;
        settlement_note: string;
        note: string;
      }>(
        `SELECT name, income_type, amount, cycle, pay_day, start_date,
                COALESCE(end_date, '') AS end_date,
                COALESCE(deposit, 0) AS deposit,
                COALESCE(received_count, 0) AS received_count,
                COALESCE(total_received, 0) AS total_received,
                is_active,
                COALESCE(status, CASE WHEN is_active = 1 THEN 'active' ELSE 'paused' END) AS status,
                COALESCE(ended_at, '') AS ended_at,
                COALESCE(settlement_note, '') AS settlement_note,
                COALESCE(note, '') AS note
         FROM fixed_incomes ORDER BY id ASC`
      ),
      db.getAllAsync<{ key: string; value: string }>(
        `SELECT key, value FROM settings`
      ),
    ]);

  return {
    app: 'QuickLedger',
    schemaVersion: 1,
    exportedAt: getLocalISOTimestamp(),
    data: {
      transactions,
      subscriptions,
      loans: loans.map((l) => ({
        ...l,
        rate_schedule: normalizeLoanRateSchedule(l.rate_schedule),
      })),
      stock_dividends,
      dca_plans,
      fixed_incomes,
      settings,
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
  const db = await getDatabase();
  const {
    transactions,
    subscriptions,
    loans,
    stock_dividends,
    dca_plans,
    fixed_incomes,
    settings,
  } = payload.data;

  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      DELETE FROM transactions;
      DELETE FROM subscriptions;
      DELETE FROM loans;
      DELETE FROM stock_dividends;
      DELETE FROM dca_plans;
      DELETE FROM fixed_incomes;
    `);

    for (const tx of transactions) {
      await db.runAsync(
        `INSERT INTO transactions (amount, type, category, note, created_at, external_id, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tx.amount,
        tx.type || 'expense',
        tx.category || 'other',
        tx.note || '',
        tx.created_at,
        tx.external_id ?? null,
        tx.source || 'manual'
      );
    }

    for (const sub of subscriptions) {
      await db.runAsync(
        `INSERT INTO subscriptions (name, amount, cycle, next_billing_date, category, color, is_active, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        sub.name,
        sub.amount,
        sub.cycle || 'monthly',
        sub.next_billing_date,
        sub.category || 'subscription',
        sub.color || '#0F766E',
        sub.is_active ?? 1,
        sub.note || ''
      );
    }

    for (const loan of loans) {
      const remMonths = loan.remaining_months ?? 12;
      const totMonths = Math.max(loan.total_months ?? 0, remMonths);
      const scheduleJson = JSON.stringify(
        normalizeLoanRateSchedule(loan.rate_schedule)
      );
      await db.runAsync(
        `INSERT INTO loans (
           name, loan_type, principal_total, remaining_principal, annual_rate,
           monthly_payment, total_months, remaining_months, grace_months_remaining,
           rate_schedule, payment_day, remind_days_before, remind_enabled,
           notification_id, is_active, status, ended_at, note
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        loan.name,
        loan.loan_type || 'mortgage',
        loan.principal_total,
        loan.remaining_principal,
        loan.annual_rate ?? 0,
        loan.monthly_payment,
        totMonths,
        remMonths,
        loan.grace_months_remaining ?? 0,
        scheduleJson,
        loan.payment_day ?? 15,
        loan.remind_days_before ?? 3,
        loan.remind_enabled ?? 1,
        loan.is_active ?? 1,
        loan.status || ((loan.is_active ?? 1) === 1 ? 'active' : 'paused'),
        loan.ended_at || '',
        loan.note || ''
      );
    }

    for (const div of stock_dividends) {
      const shares = Math.max(0, Math.round(div.shares || 0));
      await db.runAsync(
        `INSERT INTO stock_dividends (
           symbol, name, lots, shares, dividend_per_share, frequency,
           remittance_fee, apply_nhi, pay_date, note
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        div.symbol,
        div.name,
        shares / 1000,
        shares,
        div.dividend_per_share,
        div.frequency || 'quarterly',
        div.remittance_fee ?? 10,
        div.apply_nhi ?? 1,
        div.pay_date || '',
        div.note || ''
      );
    }

    for (const plan of dca_plans ?? []) {
      await db.runAsync(
        `INSERT INTO dca_plans (
           symbol, name, broker, amount, fee, deduct_days,
           buy_mode, total_shares, last_price, last_price_currency, last_price_updated_at,
           total_invested, invested_count, is_active, status, ended_at, note
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        plan.symbol,
        plan.name,
        plan.broker || '',
        plan.amount,
        plan.fee ?? 1,
        plan.deduct_days || '6',
        plan.buy_mode || 'whole_shares',
        plan.total_shares ?? 0,
        plan.last_price ?? 0,
        plan.last_price_currency || 'TWD',
        plan.last_price_updated_at || '',
        plan.total_invested ?? 0,
        plan.invested_count ?? 0,
        plan.is_active ?? 1,
        plan.status || ((plan.is_active ?? 1) === 1 ? 'active' : 'paused'),
        plan.ended_at || '',
        plan.note || ''
      );
    }

    for (const fi of fixed_incomes ?? []) {
      await db.runAsync(
        `INSERT INTO fixed_incomes (
           name, income_type, amount, cycle, pay_day, start_date, end_date,
           deposit, received_count, total_received, is_active, status,
           ended_at, settlement_note, note
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        fi.name,
        fi.income_type || 'rent_house',
        fi.amount,
        fi.cycle || 'monthly',
        fi.pay_day ?? 5,
        fi.start_date || getLocalDateString(),
        fi.end_date || '',
        fi.deposit ?? 0,
        fi.received_count ?? 0,
        fi.total_received ?? 0,
        fi.is_active ?? 1,
        fi.status || ((fi.is_active ?? 1) === 1 ? 'active' : 'paused'),
        fi.ended_at || '',
        fi.settlement_note || '',
        fi.note || ''
      );
    }

    for (const s of settings ?? []) {
      if (s.key && s.value != null) {
        await db.runAsync(
          `INSERT INTO settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          s.key,
          String(s.value)
        );
      }
    }
  });

  return {
    transactions: transactions.length,
    subscriptions: subscriptions.length,
    loans: loans.length,
    dividends: stock_dividends.length,
  };
}
