import { createHashRouter } from 'react-router-dom'
import AppLayout from './components/AppLayout'
import Dashboard from './pages/Dashboard'
import Library from './pages/Library'
import Placeholder from './pages/Placeholder'
import ProjectDetail from './pages/ProjectDetail'
import Projects from './pages/Projects'
import Settings from './pages/Settings'
import Workspace from './pages/Workspace'

/** 桌面程序用 hash 路由，避免打包后 file:// 下 history 路由 404 */
export const router = createHashRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'projects', element: <Projects /> },
      { path: 'projects/:id', element: <ProjectDetail /> },
      { path: 'library', element: <Library /> },
      { path: 'workspace', element: <Workspace /> },
      { path: 'parts', element: <Placeholder title="板件清单" summary="按图纸登记板件：材质、板厚、尺寸、数量、对称件标记，自动合计。" /> },
      { path: 'cut-batches', element: <Placeholder title="切割批次" summary="一键生成批次目录、拷 CAD、出切割清单与校验值，记录哪版切过。" /> },
      { path: 'bom', element: <Placeholder title="采购清单" summary="从板件和外购件生成采购清单，记录供应商、单价与到货状态。" /> },
      { path: 'assembly', element: <Placeholder title="组装核对" summary="按批次点件、缺件提示、现场拍照归档。" /> },
      { path: 'settings', element: <Settings /> }
    ]
  }
])
