import { Platform } from 'react-native';

// Synced with StitchMCP Design System: "Worli Dairy D2C System" (assets/8879189189744516448)
export const COLORS = {
  bg: '#faf9f6', // Stitch surface / background
  surface: '#ffffff', // Stitch surface_container_lowest
  surfaceMuted: '#f4f4f0', // Stitch surface_container_low
  primary: '#14532D', // Deep pasture green seed
  primaryMid: '#2f6b42', // Stitch primary
  primaryLight: '#b1f2be', // Stitch primary_container
  accent: '#914d00', // Stitch secondary (warm ghee amber)
  accentLight: '#ffdcc3', // Stitch secondary_container
  danger: '#a83836', // Stitch error
  dangerLight: '#fee2e2',
  info: '#0284C7',
  infoLight: '#E0F2FE',
  text: '#303330', // Stitch on_surface
  textMuted: '#5d605c', // Stitch on_surface_variant
  border: '#e1e3de', // Stitch surface_variant
};

export const SHADOW = Platform.select({
  ios: {
    shadowColor: '#0d0f0d',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
  },
  android: {
    elevation: 3,
  },
  default: {},
});
