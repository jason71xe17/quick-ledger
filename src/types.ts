export type TabKey = 'quick' | 'subscriptions' | 'dividends' | 'stats';

export interface ImportResult {
  inserted: number;
  duplicates: number;
  skipped: number;
}

export type BillingCycle = 'monthly' | 'yearly';

export type LoanType = 'mortgage' | 'personal' | 'auto' | 'student' | 'other';

export type LoanStatus = 'active' | 'paused' | 'paid_off' | 'refinanced';

export type DcaStatus = 'active' | 'paused' | 'stopped';

export type DividendFrequency = 'monthly' | 'quarterly' | 'semiannual' | 'yearly';

export type TransactionType = 'expense' | 'income';

export interface Transaction {
  id: number;
  amount: number;
  type: TransactionType;
  category: string;
  note: string;
  created_at: string; // ISO string: YYYY-MM-DDTHH:mm:ss
  source?: string; // 'manual' | 'apple_pay' | 'sms' | 'email' | 'csv' | merged
}

export interface AutoUpsertResult {
  status: 'inserted' | 'merged' | 'duplicate';
  id: number;
  note: string;
  category: string;
  source: string;
}

export interface Subscription {
  id: number;
  name: string;
  amount: number;
  cycle: BillingCycle;
  next_billing_date: string; // YYYY-MM-DD
  category: string;
  color: string;
  is_active: number; // 1 or 0 in SQLite
  note: string;
}

export interface CategorySummary {
  category: string;
  total: number;
  count: number;
}

export interface DailyTotal {
  day: string; // YYYY-MM-DD
  total: number;
}

export interface CategoryConfig {
  key: string;
  label: string;
  icon: string;
  color: string;
  bgColor: string;
}

export interface SubscriptionPreset {
  name: string;
  amount: number;
  cycle: BillingCycle;
  color: string;
  category: string;
}

export interface Loan {
  id: number;
  name: string;
  loan_type: LoanType;
  principal_total: number;
  remaining_principal: number;
  annual_rate: number; // %
  monthly_payment: number;
  remaining_months: number;
  grace_months_remaining: number; // 剩餘寬限期 (月，0 = 無寬限期 / 已結束)
  payment_day: number; // 1~31
  remind_days_before: number; // 扣款前 N 天提醒 (0 = 當天)
  remind_enabled: number; // 1 = 開啟通知, 0 = 關閉
  notification_id?: string | null;
  is_active: number;
  status: LoanStatus;
  ended_at: string;
  note: string;
}

export interface StockDividend {
  id: number;
  symbol: string;
  name: string;
  shares: number; // 持有股數 (1000 股 = 1 張)
  dividend_per_share: number; // 每股現金股利 (元)
  frequency: DividendFrequency;
  remittance_fee: number; // 匯費/手續費 (預設 10 元)
  apply_nhi: number; // 1 = 達 20,000 自動扣 2.11% 二代健保, 0 = 免扣
  pay_date: string; // 發放日或備註
  note: string;
}

export interface DividendCalculation {
  shares: number;
  grossAmount: number;
  remittanceFee: number;
  nhiFee: number;
  netAmount: number;
  payoutsPerYear: number;
  annualNet: number;
  monthlyAvgNet: number;
}

export interface DcaPlan {
  id: number;
  symbol: string;
  name: string;
  broker: string;
  amount: number; // 每次扣款金額
  fee: number; // 單次手續費 (台灣定期定額常見 1 元)
  deduct_days: string; // 每月扣款日，逗號分隔，例如 "6" 或 "6,16,26"
  total_invested: number; // 累計已投入金額
  invested_count: number; // 已扣款次數
  is_active: number; // 1 = 啟用, 0 = 暫停/終止
  status: DcaStatus;
  ended_at: string;
  note: string;
}
