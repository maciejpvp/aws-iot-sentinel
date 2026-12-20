import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { authenticate } from './lib/auth'
import { Loading, LoadError } from './components/Startup'
import './theme.css'

const root = createRoot(document.getElementById('root')!)
root.render(<Loading />)
authenticate()
  .then(() => import('./router'))
  .then(({ router }) => root.render(<RouterProvider router={router} useTransitions={false} />))
  .catch(() => root.render(<LoadError />))
