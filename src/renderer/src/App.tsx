import { RouterProvider } from 'react-router-dom'
import Toast from '@renderer/components/Toast'
import { router } from '@renderer/router'

export default function App(): JSX.Element {
  return (
    <>
      <RouterProvider router={router} />
      <Toast />
    </>
  )
}
