import type { ReactNode } from "react"

/** One per page. `context` is for the environment switch, `actions` for buttons. */
export function PageHeader({ title, context, actions }: { title: string; context?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-3">
      <h1 className="min-w-0 text-title font-semibold tracking-tight wrap-anywhere">{title}</h1>
      {context}
      {actions && <div className="ml-auto flex flex-wrap gap-2">{actions}</div>}
    </header>
  )
}
