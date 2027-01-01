import { CategoryConfig, SubscriptionPreset } from '../types';

export const EXPENSE_CATEGORIES: CategoryConfig[] = [
  {
    key: 'food',
    label: '飲食',
    icon: 'restaurant-outline',
    color: '#EA580C',
    bgColor: '#FFEDD5',
  },
  {
    key: 'drink',
    label: '飲料',
    icon: 'cafe-outline',
    color: '#92400E',
    bgColor: '#FEF3C7',
  },
  {
    key: 'transport',
    label: '交通',
    icon: 'train-outline',
    color: '#2563EB',
    bgColor: '#DBEAFE',
  },
  {
    key: 'shopping',
    label: '購物',
    icon: 'bag-handle-outline',
    color: '#DB2777',
    bgColor: '#FCE7F3',
  },
  {
    key: 'daily',
    label: '日用',
    icon: 'home-outline',
    color: '#0D9488',
    bgColor: '#CCFBF1',
  },
  {
    key: 'entertainment',
    label: '娛樂',
    icon: 'game-controller-outline',
    color: '#7C3AED',
    bgColor: '#EDE9FE',
  },
  {
    key: 'subscription',
    label: '訂閱',
    icon: 'repeat-outline',
    color: '#4F46E5',
    bgColor: '#E0E7FF',
  },
  {
    key: 'water',
    label: '水費',
    icon: 'water-outline',
    color: '#0284C7',
    bgColor: '#E0F2FE',
  },
  {
    key: 'electricity',
    label: '電費',
    icon: 'flash-outline',
    color: '#CA8A04',
    bgColor: '#FEF9C3',
  },
  {
    key: 'gas',
    label: '瓦斯費',
    icon: 'flame-outline',
    color: '#DC2626',
    bgColor: '#FEE2E2',
  },
  {
    key: 'parking',
    label: '停車費',
    icon: 'car-outline',
    color: '#0369A1',
    bgColor: '#E0F2FE',
  },
  {
    key: 'other',
    label: '其他',
    icon: 'ellipsis-horizontal-circle-outline',
    color: '#475569',
    bgColor: '#E2E8F0',
  },
];

export const INCOME_CATEGORIES: CategoryConfig[] = [
  {
    key: 'inc_salary',
    label: '薪資',
    icon: 'briefcase-outline',
    color: '#059669',
    bgColor: '#D1FAE5',
  },
  {
    key: 'inc_bonus',
    label: '獎金',
    icon: 'gift-outline',
    color: '#D97706',
    bgColor: '#FEF3C7',
  },
  {
    key: 'inc_dividend',
    label: '股息',
    icon: 'trending-up-outline',
    color: '#0F766E',
    bgColor: '#CCFBF1',
  },
  {
    key: 'inc_invest',
    label: '投資獲利',
    icon: 'stats-chart-outline',
    color: '#2563EB',
    bgColor: '#DBEAFE',
  },
  {
    key: 'inc_side',
    label: '兼職外快',
    icon: 'laptop-outline',
    color: '#7C3AED',
    bgColor: '#EDE9FE',
  },
  {
    key: 'inc_other',
    label: '其他收入',
    icon: 'cash-outline',
    color: '#16A34A',
    bgColor: '#DCFCE7',
  },
];

export const CATEGORY_MAP: Record<string, CategoryConfig> = {
  ...Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.key, c])),
  ...Object.fromEntries(INCOME_CATEGORIES.map((c) => [c.key, c])),
  loan: {
    key: 'loan',
    label: '貸款',
    icon: 'business-outline',
    color: '#B91C1C',
    bgColor: '#FEE2E2',
  },
  investment: {
    key: 'investment',
    label: '定期定額',
    icon: 'pie-chart-outline',
    color: '#0F766E',
    bgColor: '#CCFBF1',
  },
};

export const LOAN_TYPES: Array<{
  key: 'mortgage' | 'personal' | 'auto' | 'student' | 'other';
  label: string;
  icon: string;
  color: string;
}> = [
  { key: 'mortgage', label: '房貸', icon: 'home-outline', color: '#0F766E' },
  { key: 'personal', label: '信貸', icon: 'cash-outline', color: '#2563EB' },
  { key: 'auto', label: '車貸', icon: 'car-outline', color: '#EA580C' },
  { key: 'student', label: '學貸', icon: 'school-outline', color: '#7C3AED' },
  { key: 'other', label: '其他貸款', icon: 'wallet-outline', color: '#475569' },
];

export const LOAN_TYPE_MAP = Object.fromEntries(
  LOAN_TYPES.map((t) => [t.key, t])
);

export const FIXED_INCOME_TYPES: Array<{
  key: 'rent_house' | 'rent_parking' | 'rent_shop' | 'other_fixed';
  label: string;
  icon: string;
  color: string;
}> = [
  { key: 'rent_house', label: '房租收入', icon: 'home-outline', color: '#0F766E' },
  { key: 'rent_parking', label: '車位出租', icon: 'car-outline', color: '#2563EB' },
  { key: 'rent_shop', label: '店面／空間', icon: 'storefront-outline', color: '#7C3AED' },
  { key: 'other_fixed', label: '其他固定收入', icon: 'cash-outline', color: '#059669' },
];

export const FIXED_INCOME_TYPE_MAP = Object.fromEntries(
  FIXED_INCOME_TYPES.map((t) => [t.key, t])
);

export const STOCK_PRESETS: Array<{
  symbol: string;
  name: string;
  dividend_per_share: number;
  frequency: 'monthly' | 'quarterly' | 'semiannual' | 'yearly';
}> = [
  { symbol: '00878', name: '國泰永續高股息', dividend_per_share: 0.55, frequency: 'quarterly' },
  { symbol: '0056', name: '元大高股息', dividend_per_share: 1.07, frequency: 'quarterly' },
  { symbol: '00919', name: '群益台灣精選高息', dividend_per_share: 0.72, frequency: 'quarterly' },
  { symbol: '00929', name: '復華台灣科技優息', dividend_per_share: 0.11, frequency: 'monthly' },
  { symbol: '0050', name: '元大台灣50', dividend_per_share: 2.7, frequency: 'semiannual' },
  { symbol: '2330', name: '台積電', dividend_per_share: 4.5, frequency: 'quarterly' },
];

export const DCA_PRESETS: Array<{
  symbol: string;
  name: string;
  amount: number;
  deduct_days: string;
}> = [
  { symbol: '006208', name: '富邦台50', amount: 5000, deduct_days: '6,16' },
  { symbol: '0050', name: '元大台灣50', amount: 5000, deduct_days: '6' },
  { symbol: '00878', name: '國泰永續高股息', amount: 3000, deduct_days: '6,16' },
  { symbol: '0056', name: '元大高股息', amount: 3000, deduct_days: '6' },
  { symbol: '00919', name: '群益台灣精選高息', amount: 3000, deduct_days: '16' },
  { symbol: '2330', name: '台積電', amount: 5000, deduct_days: '6' },
  { symbol: 'VOO', name: 'Vanguard 標普500', amount: 6000, deduct_days: '16' },
  { symbol: 'QQQ', name: 'Invesco 納斯達克100', amount: 5000, deduct_days: '26' },
];

export function getCategoryConfig(key: string): CategoryConfig {
  return (
    CATEGORY_MAP[key] ?? {
      key: 'other',
      label: '其他',
      icon: 'ellipsis-horizontal-circle-outline',
      color: '#475569',
      bgColor: '#E2E8F0',
    }
  );
}

export const QUICK_AMOUNTS = [50, 100, 150, 200, 300, 500];

export const SUBSCRIPTION_PRESETS: SubscriptionPreset[] = [
  { name: 'iCloud+ 200GB', amount: 90, cycle: 'monthly', color: '#0284C7', category: 'subscription' },
  { name: 'Spotify', amount: 149, cycle: 'monthly', color: '#16A34A', category: 'subscription' },
  { name: 'YouTube Premium', amount: 199, cycle: 'monthly', color: '#DC2626', category: 'subscription' },
  { name: 'Netflix', amount: 290, cycle: 'monthly', color: '#B91C1C', category: 'subscription' },
  { name: 'ChatGPT Plus', amount: 650, cycle: 'monthly', color: '#0F766E', category: 'subscription' },
  { name: '健身房會員', amount: 1200, cycle: 'monthly', color: '#EA580C', category: 'subscription' },
];

export const SUBSCRIPTION_COLORS = [
  '#0F766E',
  '#2563EB',
  '#7C3AED',
  '#DC2626',
  '#EA580C',
  '#16A34A',
  '#DB2777',
  '#334155',
];
