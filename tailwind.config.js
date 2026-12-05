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
        brand: '#1e5aa8',
        panel: '#f5f6f8',
        line: '#dcdfe6'
      },
      borderRadius: {
        card: '4px'
      },
      fontSize: {
        table: ['13px', '20px'],
        cell: ['12px', '18px']
      }
    }
  },
  plugins: []
}
