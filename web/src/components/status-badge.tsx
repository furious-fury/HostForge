import type { ReactNode } from "react"

import { pill, Status } from "@/components/status"
import { cn } from "@/lib/utils"

export type StatusTone = "success" | "warning" | "error" | "info" | "neutral"

const tones = { success: "good", warning: "warning", error: "bad" } as const

/** Old screens print codes of the server, such as DOWN or rolling_back. */
function words(text: ReactNode) {
  if (typeof text !== "string" || !/^([A-Z_]+|[a-z_]+)$/.test(text)) return text
  const plain = text.replaceAll("_", " ").toLowerCase()
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

/** Old screens only. New screens use Status. */
export function StatusBadge({ children, tone = "neutral", className }: { children: ReactNode; tone?: StatusTone; className?: string }) {
  if (tone === "info" || tone === "neutral") return <span className={cn(pill, "bg-muted text-foreground", className)}>{words(children)}</span>
  return <Status tone={tones[tone]} className={className}>{words(children)}</Status>
}
