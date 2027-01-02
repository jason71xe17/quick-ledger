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

export type DcaBuyMode = 'whole_shares' | 'exact_amount';

export type FixedIncomeType =
  | 'rent_house'
  | 'rent_parking'
  | 'rent_shop'
  | 'other_fixed';

export type FixedIncomeCycle = 'monthly' | 'quarterly' | 'semiannual' | 'yearly';

export type FixedIncomeStatus =
  | 'active'
  | 'paused'
  | 'ended'
  | 'terminated_early';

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

export interface LoanRateChange {
  id: string;
  start_term: number; // 第幾期開始套用新利率（1-based）
  annual_rate: number; // 新年利率 (%)
  note?: string; // 備註，例如「央行升息半碼」「新青安補貼結束」
}

export interface Loan {
  id: number;
  name: string;
  loan_type: LoanType;
  principal_total: number;
  remaining_principal: number;
  annual_rate: number; // %
  monthly_payment: number;
  total_months: number; // 原貸款總期數（月）
  remaining_months: number;
  grace_months_remaining: number; // 剩餘寬限期 (月，0 = 無寬限期 / 已結束)
  rate_schedule: LoanRateChange[]; // 多段機動利率調整排程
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
  amount: number; // 每次設定扣款上限金額
  fee: number; // 單次手續費 (台灣定期定額常見 1 元)
  deduct_days: string; // 每月扣款日，逗號分隔，例如 "6" 或 "6,16,26"
  buy_mode: DcaBuyMode; // 'whole_shares' 台股整股(不超扣) | 'exact_amount' 足額扣款(美股/基金)
  total_shares: number; // 累計持有股數（支援小數點）
  last_price: number; // 最新查詢/成交市價（0 = 尚未取得）
  last_price_currency: string; // 幣別（'TWD' | 'USD'）
  last_price_updated_at: string; // 最後查價時間 ISO
  total_invested: number; // 累計已投入金額
  invested_count: number; // 已扣款次數
  is_active: number; // 1 = 啟用, 0 = 暫停/終止
  status: DcaStatus;
  ended_at: string;
  note: string;
}

export interface FixedIncome {
  id: number;
  name: string;
  income_type: FixedIncomeType;
  amount: number; // 每期收入金額
  cycle: FixedIncomeCycle; // 月收/季收/半年收/年收
  pay_day: number; // 每月收款日 1~31
  start_date: string; // YYYY-MM-DD 起租/起始日
  end_date: string; // YYYY-MM-DD 到期日（'' = 無期限）
  deposit: number; // 押金（不計入每月收入，結算時計算退還）
  received_count: number; // 累計已入帳期數
  total_received: number; // 累計實收總金額（含租金＋解約違約金/尾款）
  is_active: number; // 1 = 啟用, 0 = 暫停/已結束
  status: FixedIncomeStatus;
  ended_at: string; // 實際結束或提早解約日
  settlement_note: string; // 解約/到期結算摘要
  note: string;
}
