import { createHashRouter } from 'react-router-dom'
import AppLayout from '@renderer/components/AppLayout'
import AssemblyPage from '@features/assembly/ui/page'
import CuttingPage from '@features/cutting/ui/page'
import DesignPage from '@features/design/ui/page'
import EngineeringPage from '@features/engineering/ui/page'
import SelectorPage from '@features/selector/ui/page'
import SchemePage from '@features/scheme/ui/page'
import OrdersPage from '@features/orders/ui/page'
import HelpPage from '@features/help/ui/HelpPage'
import InventoryPage from '@features/inventory/ui/page'
import LibraryPage from '@features/library/ui/page'
import PartsPage from '@features/parts/ui/page'
import ProjectDetail from '@features/project/ui/ProjectDetail'
import Projects from '@features/project/ui/Projects'
import ProductsPage from '@features/products/ui/page'
import PurchasePage from '@features/purchase/ui/page'
import SettingsPage from '@features/settings/ui/page'
import TowerCardsPage from '@features/towers/ui/page'
import WorkspacePage from '@features/workspace/ui/page'
import TaskCenterPage from '@features/workcenter/ui/TaskCenterPage'
import CalendarPage from '@features/workcenter/ui/CalendarPage'
import InboxPage from '@features/workcenter/ui/InboxPage'
import NotificationsPage from '@features/business/ui/NotificationsPage'
import MilestonesPage from '@features/business/ui/MilestonesPage'
import SuppliersPage from '@features/business/ui/SuppliersPage'
import InventorySafetyPage from '@features/business/ui/InventorySafetyPage'
import RequirementsPage from '@features/business/ui/RequirementsPage'
import QualityPage from '@features/business/ui/QualityPage'
import AfterSalesPage from '@features/business/ui/AfterSalesPage'
import ReportsPage from '@features/business/ui/ReportsPage'
import AssistantPage from '@features/business/ui/AssistantPage'
import ModelsPage from '@features/business/ui/ModelsPage'
import ArchivePage from '@features/business/ui/ArchivePage'

/** 桌面程序用 hash 路由，避免打包后 file:// 下 history 路由 404 */
export const router = createHashRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      // V4.0 P5：默认首页改为智能选型；其余旧路由保留但不出现在左侧菜单
      { index: true, element: <SelectorPage /> },
      { path: 'tasks', element: <TaskCenterPage /> },
      { path: 'calendar', element: <CalendarPage /> },
      { path: 'inbox', element: <InboxPage /> },
      { path: 'notifications', element: <NotificationsPage /> },
      { path: 'milestones', element: <MilestonesPage /> },
      { path: 'suppliers', element: <SuppliersPage /> },
      { path: 'inventory-safety', element: <InventorySafetyPage /> },
      { path: 'requirements', element: <RequirementsPage /> },
      { path: 'quality', element: <QualityPage /> },
      { path: 'aftersales', element: <AfterSalesPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'assistant', element: <AssistantPage /> },
      { path: 'models', element: <ModelsPage /> },
      { path: 'archive', element: <ArchivePage /> },
      { path: 'projects', element: <Projects /> },
      { path: 'projects/:id', element: <ProjectDetail /> },
      { path: 'library', element: <LibraryPage /> },
      { path: 'engineering', element: <EngineeringPage /> },
      { path: 'selector', element: <SelectorPage /> },
      { path: 'scheme', element: <SchemePage /> },
      { path: 'orders', element: <OrdersPage /> },
      { path: 'products', element: <ProductsPage /> },
      { path: 'workspace', element: <WorkspacePage /> },
      { path: 'design', element: <DesignPage /> },
      { path: 'parts', element: <PartsPage /> },
      { path: 'cut-batches', element: <CuttingPage /> },
      { path: 'bom', element: <PurchasePage /> },
      { path: 'unit-materials', element: <TowerCardsPage /> },
      { path: 'inventory', element: <InventoryPage /> },
      { path: 'assembly', element: <AssemblyPage /> },
      { path: 'help', element: <HelpPage /> },
      { path: 'settings', element: <SettingsPage /> }
    ]
  }
])
