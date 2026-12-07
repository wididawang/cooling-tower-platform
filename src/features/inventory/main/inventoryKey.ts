/**
 * 库存匹配用的归一化键：名称 + 规格。
 * 采购清单里的名称常把规格也带上（「板件 2000*1220*1.8」），库存里一般只填「板件」，
 * 所以名称里如果含规格，先把它剥掉再比；空格、大小写、× / x / X 写法都算同一个。
 */
export function normalizeKey(name: string, spec: string): string {
  const nSpec = spec
    .trim()
    .toLowerCase()
    .replace(/[×xX]/g, '*')
    .replace(/\s+/g, '')
  let nName = name.trim().toLowerCase().replace(/\s+/g, '')
  if (nSpec && nName.includes(nSpec)) nName = nName.replace(nSpec, '')
  nName = nName.replace(/[-_—–·、,，:：]+/g, '')
  return `${nName}|${nSpec}`
}
