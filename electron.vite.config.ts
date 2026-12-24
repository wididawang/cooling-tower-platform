import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

/** 全项目统一别名：功能代码放 src/features/<功能>，引用不再数 ../../.. */
const alias = {
  '@main': resolve(__dirname, 'src/main'),
  '@preload': resolve(__dirname, 'src/preload'),
  '@renderer': resolve(__dirname, 'src/renderer/src'),
  '@shared': resolve(__dirname, 'src/shared'),
  '@features': resolve(__dirname, 'src/features')
}

/** 冒烟构建单独落 out-smoke/，不覆盖正式构建的 out/，避免冒烟版被误打包 */
const smoke = process.env.KELDE_SMOKE === '1'
const outRoot = smoke ? 'out-smoke' : 'out'
/** 构建期常量：main / preload / renderer 统一注入；正式构建为 false，只有 KELDE_SMOKE=1 的冒烟构建为 true */
const smokeEnvKeys = [
  'KELDE_SMOKE_EXPORT_DIR',
  'KELDE_CAPTURE_PLAN',
  'KELDE_BOOTSTRAP_DIR',
  'KELDE_SMOKE_IMPORT_FOLDER',
  'KELDE_SMOKE_OFFSITE_DIR',
  'KELDE_SMOKE_OFFSCREEN',
  'KELDE_SMOKE_MIGRATE_TARGET',
  'KELDE_SMOKE_RESTORE_CRASH_AT',
  'KELDE_SMOKE_LIBRARY_CRASH_AT'
]
/** 正式构建把全部冒烟环境变量读取在编译期替换成 undefined，既不生效也不把变量名/测试分支带进正式包 */
const smokeDefine: Record<string, string> = smoke
  ? { __KELDE_SMOKE__: JSON.stringify(smoke) }
  : {
      __KELDE_SMOKE__: JSON.stringify(smoke),
      ...Object.fromEntries(smokeEnvKeys.map((key) => [`process.env.${key}`, 'undefined']))
    }

export default defineConfig({
  main: {
    define: smokeDefine,
    resolve: { alias },
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: `${outRoot}/main`,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts')
        }
      }
    }
  },
  preload: {
    define: smokeDefine,
    resolve: { alias },
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: `${outRoot}/preload`,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts')
        }
      }
    }
  },
  renderer: {
    define: smokeDefine,
    resolve: { alias },
    root: resolve(__dirname, 'src/renderer'),
    build: {
      outDir: `${outRoot}/renderer`,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html')
        }
      }
    },
    plugins: [react()]
  }
})
