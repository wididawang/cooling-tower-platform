/**
 * 型号归一：忽略大小写、空格、横线、全角、括号、井号。
 * 文件名 KBL-500T.xlsx 和卡片 kbl 500t 也要能对上。
 *
 * 这是型号归一的单一真源。体检脚本 scripts/model-audit.mjs 里有一份同样的正则，
 * 改这里时务必同步改脚本，否则报告和业务判断会分叉。
 */
export function normalizeModelKey(model: string): string {
  // 只留中文/字母/数字：大小写、空格、横线、全角括号、井号都不参与比对
  return model.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').toUpperCase()
}
