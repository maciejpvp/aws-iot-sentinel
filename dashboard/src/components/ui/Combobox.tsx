import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { Popover } from 'radix-ui'

type Option = { value: string | number; label: string; disabled?: boolean; group?: string }
type Props = {
  'aria-label': string
  className?: string
  title?: string
  disabled?: boolean
  value: Option['value']
  options: Option[]
  onValueChange: (value: string) => void
}

export function Combobox({ value, options, onValueChange, className = 'scope', ...props }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, search] = useState('')
  const [cursor, move] = useState<number>()
  const focus = useRef<HTMLInputElement>(null)
  const selected = options.find((o) => o.value === value)
  const term = query.trim().toLowerCase()
  const rows = !open
    ? []
    : term
      ? options.filter((o) => (o.label + ' ' + (o.group ?? '')).toLowerCase().includes(term))
      : options
  const active =
    cursor ??
    (selected && !selected.disabled && rows.includes(selected)
      ? rows.indexOf(selected)
      : rows.findIndex((o) => !o.disabled))
  const searchable = options.length > 10
  const name = props['aria-label']
  useLayoutEffect(() => {
    if (open) document.getElementById(id + active)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, term, id])
  function choose(i: number) {
    if (!rows[i] || rows[i].disabled) return
    setOpen(false)
    onValueChange(String(rows[i].value))
  }
  function toggle(next: boolean) {
    search('')
    move(undefined)
    setOpen(next)
  }
  return (
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={'combo ' + className}
          role="combobox"
          title={selected?.label}
          {...props}
          onKeyDown={(e) => {
            if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
              e.preventDefault()
              toggle(true)
            }
          }}
        >
          <span className="truncate">{selected?.label ?? 'Wybierz'}</span>
          <ChevronDown size={14} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="combo-menu"
          aria-label={name}
          collisionPadding={8}
          sideOffset={5}
          align="start"
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            const field = focus.current ?? document.getElementById(id)
            field?.focus({ preventScroll: true })
            document.getElementById(id + active)?.scrollIntoView({ block: 'nearest' })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || (!searchable && e.key === ' ')) {
              e.preventDefault()
              choose(active)
              return
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
            e.preventDefault()
            const step = e.key === 'ArrowDown' || e.key === 'Home' ? 1 : -1
            let i = e.key === 'Home' ? -1 : e.key === 'End' ? rows.length : active
            do {
              i += step
            } while (rows[i]?.disabled)
            if (rows[i]) move(i)
          }}
        >
          {searchable && (
            <div className="combo-search">
              <Search size={15} />
              <input
                ref={focus}
                role="combobox"
                aria-expanded="true"
                aria-controls={id}
                aria-autocomplete="list"
                aria-activedescendant={active >= 0 ? id + active : undefined}
                placeholder="Szukaj…"
                aria-label={'Szukaj · ' + name}
                value={query}
                onChange={(e) => {
                  search(e.target.value)
                  move(undefined)
                }}
              />
            </div>
          )}
          <div
            role="listbox"
            aria-label={name}
            id={id}
            tabIndex={searchable ? undefined : -1}
            aria-activedescendant={active >= 0 ? id + active : undefined}
          >
            {rows.map((o, i) => (
              <div role="presentation" key={i}>
                {o.group && rows[i - 1]?.group !== o.group && <h3>{o.group}</h3>}
                <div
                  role="option"
                  aria-selected={o === selected}
                  aria-disabled={!!o.disabled}
                  data-active={active === i}
                  id={id + i}
                  onClick={() => choose(i)}
                >
                  <span>{o.label}</span>
                  {o === selected && <Check size={15} />}
                </div>
              </div>
            ))}
          </div>
          {!rows.length && (
            <p role="status" className="p-3 subtle">
              Brak wyników
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
