import type { ReactNode } from 'react'
import { Building2, ChevronRight, House, MapPin, Signpost, Store, Trees, Utensils } from 'lucide-react'
import { Button } from './ui/button'

const icons: Record<string, typeof MapPin> = {
  Gastronomia: Utensils,
  Biuro: Building2,
  'Handel i usługi': Store,
  Park: Trees,
  'Budynek mieszkalny': House,
  Ulica: Signpost,
}

export function PlaceIcon({ kind }: { kind?: string }) {
  const Icon = kind && Object.hasOwn(icons, kind) ? icons[kind] : MapPin
  return <Icon size={14} className="inline-block text-primary shrink-0" aria-label={kind || 'Miejsce'} />
}

export function MatchLegend() {
  return <p className="subtle">✓ Zgodność z punktem OSM · ≈ Przybliżenie. Lokalizacja nie potwierdza wejścia.</p>
}

export function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="between">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-semibold">{children}</span>
    </div>
  )
}
export function Row({
  title,
  sub,
  value,
  onClick,
}: {
  title: ReactNode
  sub?: ReactNode
  value?: ReactNode
  onClick: () => void
}) {
  return (
    <Button
      variant="ghost"
      className="h-auto min-h-8 w-full justify-start gap-2 whitespace-normal px-1 py-1.5 text-left text-xs"
      onClick={onClick}
    >
      <span className="min-w-0 flex-1">
        {title}
        {sub && <span className="block text-[11px] leading-4 text-muted-foreground">{sub}</span>}
      </span>
      {value}
      <ChevronRight className="size-3.5 text-muted-foreground" />
    </Button>
  )
}
