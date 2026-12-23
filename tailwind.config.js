/** @type {import('tailwindcss').Config} */
// 所有颜色都来自 index.css 中按主题重映射的语义令牌（RGB 三元组），
// 页面不再依赖「深色反转 slate」这一隐式假设：三套主题各自给出 slate 色阶映射。
const rgb = (name) => `rgb(var(--${name}-rgb) / <alpha-value>)`

module.exports = {
  content: [
    './src/renderer/index.html',
    './src/renderer/src/**/*.{ts,tsx}',
    './src/features/**/ui/**/*.{ts,tsx}'
  ],
  theme: {
    extend: {
      colors: {
        // 旧令牌（保留兼容）：全部指向语义变量
        brand: {
          DEFAULT: rgb('accent'),
          dark: rgb('accent-hover'),
          soft: rgb('accent-soft'),
          50: rgb('surface-2'),
          100: rgb('surface-3'),
          200: rgb('line-strong')
        },
        accent: rgb('accent-2'),
        cyan: rgb('accent'),
        techPurple: rgb('purple'),
        ok: rgb('ok'),
        warn: rgb('warn'),
        danger: rgb('danger'),
        panel: rgb('bg'),
        surface: rgb('bg-sidebar'),
        card: rgb('bg-card'),
        raised: rgb('bg-raised'),
        line: rgb('line'),
        lineSoft: rgb('line-soft'),
        bg: rgb('bg'),
        sidebar: rgb('bg-sidebar'),
        ink: rgb('text'),
        muted: rgb('text-2'),
        subtle: rgb('text-3'),

        // 新语义令牌：页面与公共组件优先使用
        app: {
          DEFAULT: rgb('app-bg'),
          elevated: rgb('app-bg-elevated')
        },
        surface1: rgb('surface-1'),
        surface2: rgb('surface-2'),
        surface3: rgb('surface-3'),
        strong: rgb('line-strong'),
        success: rgb('ok'),
        warning: rgb('warn'),
        critical: rgb('danger'),
        okSoft: rgb('ok-soft'),
        warnSoft: rgb('warn-soft'),
        dangerSoft: rgb('danger-soft'),
        info: rgb('accent-2'),
        violet: rgb('purple'),
        primary: rgb('text'),
        secondary: rgb('text-2'),
        tertiary: rgb('text-3'),

        // slate 色阶按主题显式映射：深色下 50~300 是底、400~950 是字；浅色下恢复常规色阶
        slate: {
          50: rgb('slate-50'),
          100: rgb('slate-100'),
          200: rgb('slate-200'),
          300: rgb('slate-300'),
          400: rgb('slate-400'),
          500: rgb('slate-500'),
          600: rgb('slate-600'),
          700: rgb('slate-700'),
          800: rgb('slate-800'),
          900: rgb('slate-900'),
          950: rgb('slate-950')
        }
      },
      fontFamily: {
        sans: [
          'Inter',
          'Segoe UI Variable Text',
          'Segoe UI',
          'Microsoft YaHei UI',
          'Microsoft YaHei',
          'PingFang SC',
          'system-ui',
          'sans-serif'
        ],
        mono: ['Cascadia Mono', 'Consolas', 'Microsoft YaHei UI', 'monospace']
      },
      spacing: {
        page: '24px',
        section: '16px',
        field: '8px'
      },
      borderRadius: {
        card: 'var(--radius-card)',
        ctl: 'var(--radius-ctl)',
        dialog: 'var(--radius-dialog)'
      },
      zIndex: {
        sticky: '20',
        dropdown: '30',
        drawer: '50',
        dialog: '60',
        toast: '70'
      },
      transitionDuration: {
        fast: 'var(--motion-fast)',
        base: 'var(--motion-base)',
        slow: 'var(--motion-slow)'
      },
      transitionTimingFunction: {
        ui: 'var(--ease-ui)'
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        elevated: 'var(--shadow-elevated)',
        pop: 'var(--shadow-pop)',
        dialog: 'var(--shadow-dialog)',
        glow: 'var(--shadow-focus)'
      },
      fontSize: {
        table: ['13px', '20px'],
        cell: ['12px', '18px']
      },
      keyframes: {
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(-6px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        },
        // 只做透明度淡入：带 transform 的页面容器会成为 fixed 元素的包含块
        'page-in': {
          from: { opacity: '0' },
          to: { opacity: '1' }
        },
        'pulse-soft': {
          '0%, 100%': { opacity: '0.55' },
          '50%': { opacity: '1' }
        },
        'pulse-status': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.45' }
        },
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        },
        'glow-sweep': {
          from: { transform: 'translateX(-130%)' },
          to: { transform: 'translateX(130%)' }
        },
        'count-in': {
          from: { opacity: '0.55', transform: 'translateY(2px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        },
        'overlay-in': {
          from: { opacity: '0' },
          to: { opacity: '1' }
        },
        'dialog-in': {
          from: { opacity: '0', transform: 'translateY(6px) scale(0.995)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' }
        },
        'drawer-in': {
          from: { opacity: '0.7', transform: 'translateX(16px)' },
          to: { opacity: '1', transform: 'translateX(0)' }
        },
        'scan-line': {
          from: { transform: 'translateX(-120%)' },
          to: { transform: 'translateX(320%)' }
        },
        'rise-in': {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        }
      },
      animation: {
        'toast-in': 'toast-in var(--motion-base) var(--ease-ui)',
        'page-in': 'page-in var(--motion-page) var(--ease-ui) both',
        'rise-in': 'rise-in var(--motion-slow) var(--ease-ui) both',
        'pulse-soft': 'pulse-soft 1.8s ease-in-out infinite',
        'pulse-status': 'pulse-status 2.2s ease-in-out infinite',
        'fade-up': 'fade-up var(--motion-slow) var(--ease-ui) both',
        'glow-sweep': 'glow-sweep 0.65s var(--ease-ui) 1',
        'scan-line': 'scan-line 0.7s var(--ease-ui) 1',
        'count-in': 'count-in var(--motion-count) var(--ease-ui) both',
        'overlay-in': 'overlay-in var(--motion-overlay) ease-out both',
        'dialog-in': 'dialog-in var(--motion-overlay) var(--ease-ui) both',
        'drawer-in': 'drawer-in var(--motion-overlay) var(--ease-ui) both'
      }
    }
  },
  plugins: []
}