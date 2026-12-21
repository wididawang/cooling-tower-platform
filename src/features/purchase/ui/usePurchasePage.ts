import { usePurchaseBase } from './usePurchaseBase'
import { usePurchaseCreateFlow } from './usePurchaseCreateFlow'

export function usePurchasePage() {
  const base = usePurchaseBase()
  const createFlow = usePurchaseCreateFlow(base)
  return { ...base, ...createFlow }
}

export type PurchasePageContext = ReturnType<typeof usePurchasePage>