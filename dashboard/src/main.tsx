import { authenticate } from './lib/auth'
import { createRoot } from 'react-dom/client'
import './theme.css'
import { Button } from './components/ui/button'

const root = createRoot(document.getElementById('root')!)
root.render(
  <main role="status" className="grid h-dvh place-items-center">
    Wczytywanie danych…
  </main>,
)
authenticate().then(() => import('./pages/DashboardPage'))
  .then(({ DashboardPage }) => root.render(<DashboardPage />))
  .catch(() =>
    root.render(
      <main role="alert" className="grid h-dvh place-content-center gap-4 text-center">
        <p>Nie można wczytać wydania. Sprawdź serwer API i aktywne dane.</p>
        <Button onClick={() => location.reload()}>Spróbuj ponownie</Button>
      </main>,
    ),
  )
