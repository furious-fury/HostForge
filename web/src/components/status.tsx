import type { ReactNode } from "react"
import { CheckCircleIcon, MinusCircleIcon, SpinnerIcon, WarningIcon, XCircleIcon } from "@/components/icons"

import { cn } from "@/lib/utils"

const tones = {
  good: { icon: CheckCircleIcon, className: "bg-good-soft text-good", dot: "bg-good" },
  warning: { icon: WarningIcon, className: "bg-warning-soft text-warning", dot: "bg-warning" },
  bad: { icon: XCircleIcon, className: "bg-bad-soft text-bad", dot: "bg-bad" },
  running: { icon: SpinnerIcon, className: "bg-accent text-accent-foreground [&_svg]:animate-spin motion-reduce:[&_svg]:animate-none", dot: "bg-accent-mark" },
  off: { icon: MinusCircleIcon, className: "bg-muted text-foreground", dot: "bg-muted-foreground" },
}

export type Tone = keyof typeof tones

/** Filled, without a border, so it looks the same on a card, a tray and the menu. */
export const pill = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-small font-semibold"

/** For a card, where a pill is too much. Always with a word beside it. */
export function StatusDot({ tone }: { tone: Tone }) {
  return <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", tones[tone].dot)} />
}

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
