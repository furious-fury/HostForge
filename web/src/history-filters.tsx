import type { ReactNode } from "react"
import { useSearchParams } from "react-router-dom"

import { AppSelect } from "@/components/app-select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

const any = "any"

/** Every filter is in the page address, so a list can be shared and Back works. */
export function useHistoryFilters(names: readonly string[]) {
  const [params, setParams] = useSearchParams()
  const change = (changes: Record<string, string>) => setParams((current) => {
    current.delete("after")
    for (const [name, value] of Object.entries(changes)) {
      if (value && value !== any) current.set(name, value)
      else current.delete(name)
    }
    return current
  }, { replace: true })

  return {
    get: (name: string) => params.get(name) ?? undefined,
    used: names.filter((name) => params.get(name)),
    after: params.get("after") ?? undefined,
    change,
    clear: () => change(Object.fromEntries(names.map((name) => [name, ""]))),
    goTo: (cursor?: string) => setParams((current) => {
      if (cursor) current.set("after", cursor)
      else current.delete("after")
      return current
    }),
  }
}

export type HistoryFilters = ReturnType<typeof useHistoryFilters>

/** The start or end of a day where you are, for the server. */
export function dayEdge(value: string | undefined, time: string) {
  const date = new Date(`${value}T${time}`)
  return value && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined
}

/** `first` is the choice that filters nothing. `reset` empties the filters that depend on this one. */
export function FilterSelect({ label, name, first, options = [], filters, reset = {} }: { label: string; name: string; first: string; options?: ReadonlyArray<{ value: string; label: string }>; filters: HistoryFilters; reset?: Record<string, string> }) {
  return <AppSelect aria-label={label} options={[{ value: any, label: first }, ...options]} value={filters.get(name) ?? any} onValueChange={(value) => filters.change({ ...reset, [name]: value })} className="min-w-0" />
}

export const named = (items: ReadonlyArray<{ id: string; name: string }> = []) => items.map(({ id, name }) => ({ value: id, label: name }))

/** Enter or leaving the field applies the text. Half a branch name matches nothing. */
export function FilterInput({ name, type, control, filters }: { name: string; type: string; control: object; filters: HistoryFilters }) {
  const value = filters.get(name) ?? ""
  return (
    <Input {...control} key={value} type={type} defaultValue={value} className="min-w-0"
      onBlur={(event) => { if (event.target.value !== value) filters.change({ [name]: event.target.value.trim() }) }}
      onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }}
    />
  )
}

/** A select has its own name for screen readers, so the label here is for the eyes. */
export function Picker({ label, hint, children }: { label: string; hint?: string | false; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span aria-hidden="true" className="text-body font-semibold">{label}</span>
      {children}
      {hint && <p className="text-small text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function HistoryPager({ filters: { after, goTo }, next, busy }: { filters: HistoryFilters; next?: string; busy: boolean }) {
  if (!after && !next) return null
  return (
    <div className="flex justify-end gap-2 border-t p-2">
      {after && <Button variant="quiet" onClick={() => goTo()}>Newest</Button>}
      <Button variant="outline" disabled={!next || busy} onClick={() => goTo(next)}>Older</Button>
    </div>
  )
}
