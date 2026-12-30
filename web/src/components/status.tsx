import type { ReactNode } from "react"
import { CheckCircleIcon, MinusCircleIcon, SpinnerIcon, WarningIcon, XCircleIcon } from "@/components/icons"

import { cn } from "@/lib/utils"

const tones = {
  good: { icon: CheckCircleIcon, className: "border-good/30 bg-good/10 text-good" },
  warning: { icon: WarningIcon, className: "border-warning/30 bg-warning/10 text-warning" },
  bad: { icon: XCircleIcon, className: "border-bad/30 bg-bad/10 text-bad" },
  running: { icon: SpinnerIcon, className: "text-foreground [&_svg]:animate-spin [&_svg]:text-accent-mark motion-reduce:[&_svg]:animate-none" },
  off: { icon: MinusCircleIcon, className: "text-muted-foreground" },
}

export type Tone = keyof typeof tones

/** One pill shows one fact. Use two pills for two facts. */
export function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  const { icon: ToneIcon, className } = tones[tone]

  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border bg-card py-0.5 pr-2.5 pl-1.5 text-small font-semibold", className)}>
      <ToneIcon size={16} aria-hidden="true" />
      {children}
    </span>
  )
}
