import { Popover } from 'radix-ui'
import { Info, X } from 'lucide-react'
import type { ReactNode } from 'react'

export function Help({ name, children }: { name: string; children: ReactNode }) {
  const question = 'Jak liczymy ' + name + '?'
  return (
    <Popover.Root>
      <Popover.Trigger className="info" aria-label={question} title={question}>
        <Info size={15} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="panel shadow-panel z-50 p-3 w-[min(320px,90vw)] max-h-[85dvh] overflow-auto text-[13px]"
          collisionPadding={10}
          sideOffset={4}
          align="end"
          aria-label={question}
        >
          <div className="between mb-1">
            <b>{question}</b>
            <Popover.Close className="info" aria-label="Zamknij pomoc">
              <X size={15} />
            </Popover.Close>
          </div>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
