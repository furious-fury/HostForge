import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export type Fact = {
  label: string
  value: ReactNode
  /** Use the code font: addresses, times, commits and numbers. */
  mono?: boolean
}

/** Labels with their values, side by side as far as they fit. `card` is for use outside a tray. */
export function Facts({ items, card = false }: { items: readonly Fact[]; card?: boolean }) {
  return (
    <dl className={cn("grid grid-cols-[repeat(auto-fit,minmax(min(8.5rem,100%),1fr))] gap-x-6 gap-y-3.5 p-3.5", card && "rounded-card border bg-card shadow-raised")}>
      {items.map(({ label, value, mono }) => (
        <div key={label} className="min-w-0">
          <dt className="text-small text-muted-foreground">{label}</dt>
          <dd className={cn("mt-1 min-w-0 wrap-anywhere", mono ? "font-mono text-small" : "text-body")}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
