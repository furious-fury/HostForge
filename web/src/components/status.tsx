import type { ReactNode } from "react"
import { CheckCircleIcon, MinusCircleIcon, SpinnerIcon, WarningIcon, XCircleIcon } from "@/components/icons"

import { cn } from "@/lib/utils"

const tones = {
  good: { icon: CheckCircleIcon, className: "bg-good-soft text-good" },
  warning: { icon: WarningIcon, className: "bg-warning-soft text-warning" },
  bad: { icon: XCircleIcon, className: "bg-bad-soft text-bad" },
  running: { icon: SpinnerIcon, className: "bg-accent text-accent-foreground [&_svg]:animate-spin motion-reduce:[&_svg]:animate-none" },
  off: { icon: MinusCircleIcon, className: "bg-muted text-foreground" },
}

export type Tone = keyof typeof tones

/** Filled, without a border, so it looks the same on a card, a tray and the menu. */
export const pill = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-small font-semibold"

/** One pill shows one fact. Use two pills for two facts. */
export function Status({ tone, children, className: more }: { tone: Tone; children: ReactNode; className?: string }) {
  const { icon: ToneIcon, className } = tones[tone]

  return (
    <span className={cn(pill, "pl-1.5", className, more)}>
      <ToneIcon size={16} aria-hidden="true" />
      {children}
    </span>
  )
}
