import type { ReactNode } from "react"

import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

export type StatusTone = "success" | "warning" | "error" | "info" | "neutral"

const toneClasses: Record<StatusTone, string> = {
  success: "bg-card text-good",
  warning: "bg-card text-warning",
  error: "bg-card text-bad",
  info: "bg-card text-foreground",
  neutral: "bg-card text-muted-foreground",
}

type StatusBadgeProps = {
  children: ReactNode
  tone?: StatusTone
  dot?: boolean
  icon?: ReactNode
  className?: string
}

export function StatusBadge({ children, tone = "neutral", dot = false, icon, className }: StatusBadgeProps) {
  return <Badge variant="outline" className={cn("gap-1.5 rounded-full px-2 py-0.5 text-small", toneClasses[tone], className)}>{dot && <span className="size-1.5 rounded-full bg-current" />}{icon}{children}</Badge>
}
