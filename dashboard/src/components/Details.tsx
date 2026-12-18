import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from './ui/button'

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
