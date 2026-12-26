import { Navigate, createHashRouter } from 'react-router-dom'
import AppLayout from '@renderer/components/AppLayout'
import TowerLibraryPage from '@features/engineering/ui/TowerLibraryPage'
import SelectorPage from '@features/selector/ui/page'
import WorkbenchPage from '@features/workbench/ui/page'
import SchemePage from '@features/scheme/ui/page'
import OrdersPage from '@features/orders/ui/page'
import LibraryPage from '@features/library/ui/LibraryPage'
import HelpPage from '@features/help/ui/HelpPage'
import SettingsPage from '@features/settings/ui/page'

/** 桌面程序用 hash 路由，避免打包后 file:// 下 history 路由 404 */
export const router = createHashRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <WorkbenchPage /> },
      { path: 'workbench', element: <WorkbenchPage /> },
      { path: 'selector', element: <SelectorPage /> },
      { path: 'scheme', element: <SchemePage /> },
      { path: 'engineering', element: <TowerLibraryPage /> },
      { path: 'library', element: <LibraryPage /> },
      { path: 'orders', element: <OrdersPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'help', element: <HelpPage /> },
      { path: '*', element: <Navigate to="/" replace /> }
    ]
  }
])