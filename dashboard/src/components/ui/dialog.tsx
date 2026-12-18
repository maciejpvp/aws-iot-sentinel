import { Dialog as Primitive } from 'radix-ui'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from './button'

export const Dialog = Primitive.Root
export const DialogTrigger = Primitive.Trigger
export function DialogContent({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay data-slot="dialog-overlay" className="fixed inset-0 z-30 bg-black/50" />
      <Primitive.Content
        aria-describedby={undefined}
        className="panel fixed top-1/2 left-1/2 z-40 max-h-[85dvh] w-[min(94vw,440px)] -translate-x-1/2 -translate-y-1/2 overflow-auto text-xs"
      >
        <div className="between border-b px-4 py-2">
          <Primitive.Title className="text-sm font-semibold">{title}</Primitive.Title>
          <Primitive.Close asChild>
            <Button size="icon-sm" variant="ghost" aria-label="Zamknij">
              <X />
            </Button>
          </Primitive.Close>
        </div>
        <div className="space-y-3 p-4">{children}</div>
      </Primitive.Content>
    </Primitive.Portal>
  )
}
