/** @type {import('tailwindcss').Config} */
const SANS = [
  '-apple-system',
  'BlinkMacSystemFont',
  '"Segoe UI"',
  'Roboto',
  '"Helvetica Neue"',
  'Arial',
  '"PingFang SC"',
  '"Hiragino Sans GB"',
  '"Microsoft YaHei"',
  '"Noto Sans SC"',
  'sans-serif',
];
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // System font stacks only — no external font requests (privacy + offline).
      // Clear sans everywhere; mono keeps Latin/digits monospaced but falls
      // back to CJK sans (never serif) so Chinese never renders thin/fuzzy.
      fontFamily: {
        sans: SANS,
        serif: SANS,
        mono: [
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          '"Liberation Mono"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'sans-serif',
        ],
      },
      // Readable scale: labels >=12px, body 15-16px, generous line-height.
      fontSize: {
        xs: ['13px', { lineHeight: '1.55' }],
        sm: ['15px', { lineHeight: '1.6' }],
        base: ['16px', { lineHeight: '1.65' }],
        lg: ['18px', { lineHeight: '1.55' }],
        xl: ['20px', { lineHeight: '1.45' }],
        '2xl': ['24px', { lineHeight: '1.35' }],
        '3xl': ['30px', { lineHeight: '1.25' }],
        '4xl': ['36px', { lineHeight: '1.2' }],
        '5xl': ['48px', { lineHeight: '1.1' }],
      },
      colors: {
        bg: 'var(--bg-primary)',
        surface: 'var(--bg-surface)',
        recessed: 'var(--bg-recessed)',
        ink: 'var(--text-primary)',
        muted: 'var(--text-muted)',
        line: 'var(--border-line)',
        'line-strong': 'var(--border-strong)',
        accent: 'var(--accent)',
        'accent-ink': 'var(--accent-ink)',
        danger: 'var(--danger)',
        positive: 'var(--positive)',
      },
    },
  },
  plugins: [],
};
