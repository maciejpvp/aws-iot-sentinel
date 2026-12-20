import { Button } from './ui/button'

export function Loading() {
  return <main role="status" className="grid h-dvh place-items-center">Wczytywanie danych…</main>
}

export function LoadError() {
  return (
    <main role="alert" className="grid h-dvh place-content-center gap-4 text-center">
      <p>Nie można wczytać wydania. Sprawdź serwer API i aktywne dane.</p>
      <Button onClick={() => location.reload()}>Spróbuj ponownie</Button>
    </main>
  )
}
