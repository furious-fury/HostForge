import { type ReactNode, useId } from "react"

import { cn } from "@/lib/utils"

type TrayProps = {
  title: string
  /** One fact or one action, shown on the right of the title. */
  aside?: ReactNode
  /** Fills the tray with the accent. Only for work that is running now. */
  running?: boolean
  className?: string
  children: ReactNode
}

export function Tray({ title, aside, running = false, className, children }: TrayProps) {
  const titleID = useId()

  return (
    <section
      aria-labelledby={titleID}
      className={cn("flex min-w-0 flex-col rounded-tray border px-1 pb-1", running ? "border-accent bg-accent text-accent-foreground" : "bg-tray", className)}
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1.5">
        <h2 id={titleID} className="font-mono text-body font-medium">{title}</h2>
        {aside && <div className={cn("font-mono text-small", !running && "text-muted-foreground")}>{aside}</div>}
      </div>
      <div className={cn("min-w-0 flex-1 overflow-hidden rounded-card border bg-card text-foreground shadow-raised", running && "border-card")}>{children}</div>
    </section>
  )
}
