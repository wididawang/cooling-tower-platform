/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/renderer/index.html',
    './src/renderer/src/**/*.{ts,tsx}',
    './src/features/**/ui/**/*.{ts,tsx}'
  ],
  theme: {
    extend: {
      colors: {
        // 主色是偏深的工业蓝：主按钮、选中态、链接都用它，长时间盯着眼睛不累
        brand: {
          DEFAULT: '#1d5db1',
          dark: '#164a90',
          50: '#eef4fb',
          100: '#dce9f8'
        },
        panel: '#f4f6f9',
        line: '#e3e7ee'
      },
      borderRadius: {
        card: '10px',
        ctl: '6px'
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.04), 0 1px 3px rgba(16, 24, 40, 0.03)',
        pop: '0 18px 48px rgba(15, 23, 42, 0.18)'
      },
      fontSize: {
        table: ['13px', '20px'],
        cell: ['12px', '18px']
      },
      keyframes: {
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(-6px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        }
      },
      animation: {
        'toast-in': 'toast-in 0.18s ease-out'
      }
    }
  },
  plugins: []
}
