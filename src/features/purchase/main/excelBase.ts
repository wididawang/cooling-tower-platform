/** 兼容旧导入：ExcelJS 运行时加载已提到主进程公共层 @main/utils/excelRuntime */
export { loadExcelJs, type ExcelJSModule } from '@main/utils/excelRuntime'

const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }

/** 两张表外框都用同一套细灰线，客户看起来是一套东西 */
export const EXCEL_BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN }
