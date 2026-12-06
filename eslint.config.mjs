// ESLint 9 扁平配置：只跑源码，打包产物和依赖不参与
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'release/**',
      'release-dir/**',
      'dist/**',
      'build/**',
      'node_modules/**',
      'scripts/**',
      '*.config.*',
      // 根目录下的临时脚本（截图、实验）不参与
      '**/*.cjs',
      '**/*.js',
      '**/*.mjs'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      // TS 自己有检查，no-undef 会把 JSX 全局、node 全局误报
      'no-undef': 'off',
      // 全项目约定：不允许 any，确有必要时写 unknown + 收窄
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }]
    }
  },
  {
    // 主进程里 exceljs / jszip 是故意按需 require 的（体积大、打包后走 vendor），不算违规
    files: ['src/**/main/**/*.ts'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off'
    }
  },
  {
    files: ['src/renderer/**/*.tsx', 'src/features/*/ui/**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  }
)
