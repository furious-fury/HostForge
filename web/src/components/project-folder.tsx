import type { ReactNode } from "react"
import { Link } from "react-router-dom"

import { StatusDot, type Tone } from "@/components/status"
import { cn } from "@/lib/utils"

type ProjectFolderProps = {
  name: string
  href: string
  status: { tone: Tone; label: string }
  detail: string
  /** Grey, for an archived project. */
  muted?: boolean
  /** The three dots in the corner. */
  menu?: ReactNode
}

/** A folder: the back and its tab in the accent, and a card as the front. */
export function ProjectFolder({ name, href, status, detail, muted = false, menu }: ProjectFolderProps) {
  return (
    <div className="group relative pt-11">
      {/* The back ends behind the middle of the front, so no colour shows around the lower corners. */}
      <div aria-hidden="true" className={cn("absolute inset-x-0 top-[18px] bottom-1/3", muted ? "text-muted" : "text-accent")}>
        <svg viewBox="0 0 104 18" className="absolute bottom-full left-0 -mb-0.5 h-[18px] w-[104px]" fill="currentColor"><path d="M0 18V12A12 12 0 0 1 12 0h54c5 0 8 2 11 6l5 7c3 4 6 5 11 5z" /></svg>
        <div className="size-full rounded-tr-tray bg-current" />
      </div>
      <div className="relative flex h-28 flex-col justify-between rounded-tray border bg-card p-3.5 shadow-raised transition-[translate,border-color] duration-200 group-hover:translate-y-1 group-hover:border-muted-foreground motion-reduce:transition-none">
        <Link to={href} className="focus-ring mr-9 truncate rounded-sm text-heading font-semibold after:absolute after:inset-x-0 after:-top-11 after:bottom-0" title={name}>{name}</Link>
        {menu && <div className="absolute top-1 right-1">{menu}</div>}
        <p className="flex items-center justify-between gap-3 text-small text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-2"><StatusDot tone={status.tone} /><span className="truncate">{status.label}</span></span>
          <span className="shrink-0">{detail}</span>
        </p>
      </div>
    </div>
  )
}
