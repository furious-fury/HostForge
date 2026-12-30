import type { ReactNode } from "react"
import { ArrowClockwiseIcon } from "@phosphor-icons/react"

import { Button } from "@/components/ui/button"

/** Say what goes here. `action` adds the first one. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-6 text-center text-body text-muted-foreground">
      <p className="max-w-prose">{children}</p>
      {action}
    </div>
  )
}

/** Grey rows in the place of a list or table, so the page does not jump. */
export function LoadingRows({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-label={label} className="divide-y">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex h-14 animate-pulse items-center justify-between gap-6 px-3.5 motion-reduce:animate-none">
          <span className="h-3 w-2/5 rounded-full bg-muted" />
          <span className="h-3 w-1/5 rounded-full bg-muted" />
        </div>
      ))}
    </div>
  )
}

/** `what` completes the sentence "Could not load ...". */
export function LoadError({ what, requestID, onRetry }: { what: string; requestID?: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-6 text-center text-body">
      <p>Could not load {what}.</p>
      <Button variant="outline" onClick={onRetry}><ArrowClockwiseIcon />Try again</Button>
      {requestID && <p className="text-small text-muted-foreground">Request ID: <span className="font-mono select-all wrap-anywhere">{requestID}</span></p>}
    </div>
  )
}
