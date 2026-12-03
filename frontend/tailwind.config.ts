import type { Config } from 'tailwindcss';

/** Colour helper: tokens are RGB triplets in CSS variables so alpha modifiers work (bg-primary/10). */
const v = (name: string) => `rgb(var(${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: { DEFAULT: v('--color-primary'), hover: v('--color-primary-hover') },
        nav: { active: v('--color-nav-active'), 'active-bg': v('--color-nav-active-bg'), idle: '#4B5563' },
        canvas: v('--color-canvas'),
        'auth-hero': v('--color-auth-hero'),
        'account-header': v('--color-account-header'),
        surface: '#FFFFFF',
        line: { DEFAULT: '#DEE2E6', subtle: '#F3F4F6', input: '#D1D5DB' },
        ink: { DEFAULT: '#212529', table: '#42444A', muted: '#6B7280', tab: '#475569', faint: '#9CA3AF', placeholder: '#6B7280' },
        search: '#EDEDED',
        success: { DEFAULT: '#40A636', soft: '#E8F6E6', ink: '#2F7D27' },
        danger: { DEFAULT: '#F54747', soft: '#FDECEC', ink: '#C62828', strong: '#DC2626', 'strong-hover': '#B91C1C' },
        warning: { DEFAULT: '#F59E0B', soft: '#FEF3C7', ink: '#B45309' },
        info: { DEFAULT: '#2563EB', soft: '#E8EEFD', ink: '#1D4ED8' },
        violet: { DEFAULT: '#7C3AED', soft: '#EDE9FE' },
        avatar: { bg: '#E0F2FE', ink: '#0EA5E9' },
        chart: {
          1: '#2563EB',
          2: '#D97706',
          3: '#0D9488',
          4: '#9333EA',
          5: '#DB2777',
          6: '#65A30D',
        },
      },
      fontFamily: {
        sans: ['-apple-system', '"SF Pro Text"', 'Inter', 'Helvetica', 'Arial', 'sans-serif'],
      },
      fontSize: {
        'table-head': ['13.6px', { lineHeight: '20px', fontWeight: '600' }],
        'table-cell': ['12.8px', { lineHeight: '18px', fontWeight: '500' }],
      },
      spacing: {
        sidebar: '224px',
        'sidebar-collapsed': '64px',
        header: '55px',
        tabbar: '46px',
      },
      borderRadius: { card: '8px' },
      boxShadow: {
        overlay: '0 10px 30px rgba(15, 23, 42, 0.15)',
        menu: '0 4px 16px rgba(15, 23, 42, 0.12)',
      },
      keyframes: {
        'slide-in-right': { from: { transform: 'translateX(100%)' }, to: { transform: 'translateX(0)' } },
        'slide-in-left': { from: { transform: 'translateX(-100%)' }, to: { transform: 'translateX(0)' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'zoom-in': { from: { opacity: '0', transform: 'translate(-50%, -48%) scale(.97)' }, to: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' } },
        shimmer: { '0%': { backgroundPosition: '-400px 0' }, '100%': { backgroundPosition: '400px 0' } },
      },
      animation: {
        'slide-in-right': 'slide-in-right 200ms ease-out',
        'slide-in-left': 'slide-in-left 200ms ease-out',
        'fade-in': 'fade-in 150ms ease-out',
        'zoom-in': 'zoom-in 150ms ease-out',
        shimmer: 'shimmer 1.4s linear infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
