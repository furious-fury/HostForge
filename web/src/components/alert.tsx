import type { ReactNode } from "react"
import { WarningIcon, XCircleIcon } from "@phosphor-icons/react"

import { cn } from "@/lib/utils"

type AlertProps = {
  tone?: "bad" | "warning"
  /** What happened. */
  title: string
  /** What it means, and what still works. */
  children: ReactNode
  /** The one button that helps. */
  action?: ReactNode
}

export function Alert({ tone = "bad", title, children, action }: AlertProps) {
  const ToneIcon = tone === "bad" ? XCircleIcon : WarningIcon

  return (
    <div role="alert" className={cn("flex flex-wrap items-center justify-between gap-3 rounded-tray border bg-card p-3", tone === "bad" ? "border-bad" : "border-warning")}>
      <div className="flex min-w-0 flex-1 basis-64 gap-3">
        <ToneIcon size={20} aria-hidden="true" className={cn("shrink-0", tone === "bad" ? "text-bad" : "text-warning")} />
        <div className="min-w-0 text-body wrap-anywhere">
          <p className="font-semibold">{title}</p>
          <div className="text-muted-foreground">{children}</div>
        </div>
      </div>
      {action}
    </div>
  )
}
