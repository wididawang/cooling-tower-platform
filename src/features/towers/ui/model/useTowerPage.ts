import { useTowerActions } from './useTowerActions'
import { useTowerCards } from './useTowerCards'
import { useTowerExport } from './useTowerExport'

export function useTowerPage() {
  const state = useTowerCards()
  const actions = useTowerActions(state)
  const exporter = useTowerExport(state)
  return { ...state, ...actions, ...exporter }
}

export type TowerPageContext = ReturnType<typeof useTowerPage>
