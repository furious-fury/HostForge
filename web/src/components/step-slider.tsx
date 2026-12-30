import { useId } from "react"

import { Slider } from "@/components/ui/slider"

type StepSliderProps = {
  label: string
  /** Every value it can stop at, from low to high. */
  steps: readonly number[]
  value: number
  format: (value: number) => string
  onChange: (value: number) => void
}

/** Picks an amount from fixed steps. The steps need not be even, so a wide range stays easy to hit. */
export function StepSlider({ label, steps, value, format, onChange }: StepSliderProps) {
  const id = useId()
  const last = steps.length - 1
  const index = Math.max(0, steps.indexOf(value))
  // The thumb stays inside the track at both ends, so the marks move in by half of it.
  const left = (step: number) => `calc(0.75rem + (100% - 1.5rem) * ${last ? step / last : 0})`

  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex items-baseline justify-between gap-4">
        <span id={id} className="text-body font-semibold">{label}</span>
        <output className="font-mono text-body font-semibold">{format(steps[index])}</output>
      </div>
      <Slider
        aria-labelledby={id}
        aria-valuetext={format(steps[index])}
        min={0}
        max={Math.max(1, last)}
        step={1}
        value={[index]}
        disabled={last < 1}
        onValueChange={([next]) => {
          // A phone gives a short tick for each step, like a real dial.
          navigator.vibrate?.(6)
          onChange(steps[next])
        }}
        className="h-11 cursor-pointer"
      />
      <div aria-hidden="true" className="relative -mt-2 h-2">
        {steps.map((step, position) => <span key={step} className={`absolute top-0 w-px -translate-x-1/2 bg-muted-foreground ${position <= index ? "h-2" : "h-1.5 opacity-50"}`} style={{ left: left(position) }} />)}
      </div>
      <div className="mt-1 flex justify-between font-mono text-small text-muted-foreground"><span>{format(steps[0])}</span>{last > 0 && <span>{format(steps[last])}</span>}</div>
    </div>
  )
}
