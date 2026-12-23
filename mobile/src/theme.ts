/**
 * Design tokens mirrored 1:1 from the web app (`app/globals.css` :root and
 * the `.voice-*` / `.field` rules) so the mobile intake form is visually
 * identical to the web one: same colors, spacing, radii and type sizes
 * (mobile uses the >=16px input size the web stylesheet applies at <=620px,
 * which also stops iOS focus zoom).
 */
import type { EquipmentStatus } from './types';

export const theme = {
  colors: {
    bg: '#f7f8f5',
    surface: '#ffffff',
    ink: '#26332c',
    muted: '#6c7863',
    border: '#e7eae3',
    lime: '#c4e99a',
    limeLight: '#f0f7e7',
    // Voice card + hold button (web .voice-assistant / .voice-hold-button)
    voiceCardBg: '#f4f9f0',
    voiceCardBorder: '#cddfc3',
    voiceLiveBorder: '#d9e8cf',
    holdButton: '#315a31',
    holdButtonRecording: '#a12020',
    fieldBorder: '#e3ead9',
    fieldFocusBorder: '#a9c488',
    fieldText: '#435d38',
    label: '#526848',
    error: '#a12020',
    primaryButton: '#2b3b30',
  },
  spacing: {
    screenPadding: 20,
    cardPadding: 14,
    fieldGap: 18,
    labelGap: 7,
    sectionGap: 18,
  },
  radii: {
    card: 14,
    input: 7,
    button: 9,
    liveTranscript: 9,
  },
  sizes: {
    holdButtonMinHeight: 44,
    inputMinHeight: 46,
    inputFontSize: 16,
    labelFontSize: 12,
    bodyFontSize: 14,
  },
} as const;

/** Status badge colors (soft tints matching the web status pills). */
export const STATUS_STYLES: Record<EquipmentStatus, { bg: string; fg: string }> = {
  repairing: { bg: '#fdf1dc', fg: '#8a5a12' },
  ready: { bg: '#e9f5df', fg: '#3f5c2a' },
  unrepaired: { bg: '#fdeceb', fg: '#8c2b2b' },
  returned: { bg: '#e7eef8', fg: '#2b4a73' },
};
