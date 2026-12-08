import { Platform } from 'react-native';

export const COLORS = {
  bg: '#F8F7F4', // Warm milk-cream canvas
  surface: '#FFFFFF',
  surfaceMuted: '#F1F5F9',
  primary: '#14532D', // Deep pasture forest green
  primaryLight: '#DCFCE7',
  primaryMid: '#16A34A',
  accent: '#D97706', // Pure ghee gold
  accentLight: '#FEF3C7',
  danger: '#DC2626',
  dangerLight: '#FEE2E2',
  info: '#0284C7',
  infoLight: '#E0F2FE',
  text: '#0F172A',
  textMuted: '#64748B',
  border: '#E2E8F0',
};

export const SHADOW = Platform.select({
  ios: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
  },
  android: {
    elevation: 3,
  },
  default: {},
});
