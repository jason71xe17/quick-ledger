export const Colors = {
  background: '#F4F6F8',
  surface: '#FFFFFF',
  surfaceMuted: '#EEF2F6',
  ink: '#0F172A',
  inkSecondary: '#475569',
  inkMuted: '#94A3B8',
  border: '#E2E8F0',
  primary: '#0F766E',
  primaryLight: '#CCFBF1',
  primaryDark: '#115E59',
  cardDark: '#0F172A',
  cardDarkSecondary: '#1E293B',
  danger: '#DC2626',
  dangerLight: '#FEE2E2',
  warning: '#D97706',
  warningLight: '#FEF3C7',
  success: '#059669',
  successLight: '#D1FAE5',
};

export const Shadows = {
  card: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  floating: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 5,
  },
};

export function formatCurrency(amount: number): string {
  const rounded = Math.round(amount);
  return `NT$ ${rounded.toLocaleString('zh-TW')}`;
}
