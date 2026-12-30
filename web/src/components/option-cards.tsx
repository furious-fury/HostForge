import { type ReactNode, useId } from "react"

import { cn } from "@/lib/utils"

type Option<Value extends string> = {
  value: Value
  label: string
  detail?: ReactNode
  /** Stands before the label, such as a logo. */
  mark?: ReactNode
  disabled?: boolean
}

type OptionCardsProps<Value extends string> = {
  /** Names the group. It is not shown, because the title of the tray says it. */
  label: string
  options: readonly Option<Value>[]
  value?: Value
  onChange: (value: Value) => void
  className?: string
}

/** One choice out of a few, when each needs a logo or a second line. Use `AppSelect` for a long list. */
export function OptionCards<Value extends string>({ label, options, value, onChange, className }: OptionCardsProps<Value>) {
  const name = useId()
  return (
    <fieldset className={cn("grid min-w-0 gap-2", className)}>
      <legend className="sr-only">{label}</legend>
      {options.map(({ value: option, label: text, detail, mark, disabled }) => (
        <label
          key={option}
          className={cn(
            "relative flex min-h-11 min-w-0 items-center gap-3 rounded-control border bg-card px-3 py-2",
            "has-checked:border-foreground has-checked:ring-1 has-checked:ring-foreground",
            "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-foreground",
            disabled ? "cursor-not-allowed bg-muted text-muted-foreground" : "cursor-pointer hover:bg-muted/50",
          )}
        >
          <input type="radio" className="sr-only" name={name} value={option} checked={option === value} disabled={disabled} onChange={() => onChange(option)} />
          {mark}
          <span className="min-w-0">
            <span className="block text-body font-semibold">{text}</span>
            {detail && <span className="block text-small text-muted-foreground">{detail}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  )
}
