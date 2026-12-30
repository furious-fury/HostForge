import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"

type SaveRowProps = {
  busy: boolean
  changed: boolean
  valid?: boolean
  error: string | null
  onReset: () => void
  /** Other buttons for the same thing, on the right. */
  children?: ReactNode
}

/** The end of a settings form. */
export function SaveRow({ busy, changed, valid = true, error, onReset, children }: SaveRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t p-3.5">
      <Button type="submit" busy={busy} disabled={!changed || !valid}>Save</Button>
      {changed && <Button type="button" variant="quiet" disabled={busy} onClick={onReset}>Undo changes</Button>}
      {children && <div className="ml-auto flex flex-wrap gap-2">{children}</div>}
      {error && <p role="alert" className="w-full text-body text-bad">Not saved. {error}</p>}
    </div>
  )
}
