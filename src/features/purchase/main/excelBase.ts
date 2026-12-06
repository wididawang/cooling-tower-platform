import path from 'path'

/** 导出/导入共用：exceljs 体积大，只在真正读写 Excel 时按需加载 */
export type ExcelJSModule = typeof import('exceljs')

/** 打包后优先用 out/vendor/exceljs.cjs（见 scripts/build-vendor.mjs），它把传递依赖全内联；
 *  开发态没跑 build-vendor 时退回 node_modules。 */
export function loadExcelJs(): ExcelJSModule {
  try {
    return require(path.join(__dirname, '../vendor/exceljs.cjs')) as ExcelJSModule
  } catch {
    return require('exceljs') as ExcelJSModule
  }
}

const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }

/** 两张表外框都用同一套细灰线，客户看起来是一套东西 */
export const EXCEL_BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN }
