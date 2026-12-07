import { createHashRouter } from 'react-router-dom'
import AppLayout from '@renderer/components/AppLayout'
import AssemblyPage from '@features/assembly/ui/page'
import CuttingPage from '@features/cutting/ui/page'
import DashboardPage from '@features/dashboard/ui/page'
import InventoryPage from '@features/inventory/ui/page'
import LibraryPage from '@features/library/ui/page'
import PartsPage from '@features/parts/ui/page'
import ProjectDetail from '@features/project/ui/ProjectDetail'
import Projects from '@features/project/ui/Projects'
import PurchasePage from '@features/purchase/ui/page'
import SettingsPage from '@features/settings/ui/page'
import TowerCardsPage from '@features/towers/ui/page'
import WorkspacePage from '@features/workspace/ui/page'

/** 桌面程序用 hash 路由，避免打包后 file:// 下 history 路由 404 */
export const router = createHashRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'projects', element: <Projects /> },
      { path: 'projects/:id', element: <ProjectDetail /> },
      { path: 'library', element: <LibraryPage /> },
      { path: 'workspace', element: <WorkspacePage /> },
      { path: 'parts', element: <PartsPage /> },
      { path: 'cut-batches', element: <CuttingPage /> },
      { path: 'bom', element: <PurchasePage /> },
      { path: 'unit-materials', element: <TowerCardsPage /> },
      { path: 'inventory', element: <InventoryPage /> },
      { path: 'assembly', element: <AssemblyPage /> },
      { path: 'settings', element: <SettingsPage /> }
    ]
  }
])
