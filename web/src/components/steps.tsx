import { Blocks } from "@/components/blocks"
import { cn } from "@/lib/utils"

export type Step = {
  label: string
  /** "skipped" never ran, because the work ended before it. */
  state: "waiting" | "running" | "done" | "failed" | "skipped"
  /** For example "38s". */
  time?: string
}

const stepBlocks = 8

export function Steps({ steps }: { steps: readonly Step[] }) {
  return (
    <ol aria-live="polite" className="grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-x-2.5 gap-y-3.5">
      {steps.map((step) => (
        <li key={step.label} aria-current={step.state === "running" ? "step" : undefined} className="flex flex-col gap-2 text-small">
          {step.state === "failed"
            ? <span aria-hidden="true" className="h-2.5 rounded-block bg-bad" />
            : <Blocks filled={step.state === "done" ? stepBlocks : step.state === "running" ? stepBlocks / 2 : 0} total={stepBlocks} running={step.state === "running"} />}
          <span className="flex justify-between gap-1.5">
            <span className={cn((step.state === "waiting" || step.state === "skipped") && "text-muted-foreground", step.state === "running" && "font-semibold", step.state === "failed" && "font-semibold text-bad")}>
              {step.label}
              {step.state === "failed" ? " failed" : <span className="sr-only">, {step.state === "skipped" ? "not started" : step.state}</span>}
            </span>
            {step.time && <span className="font-mono text-muted-foreground">{step.time}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}
