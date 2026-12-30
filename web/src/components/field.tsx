import { type ReactNode, useId } from "react"

type ControlProps = {
  id: string
  "aria-describedby": string | undefined
  "aria-invalid": true | undefined
}

type FieldProps = {
  label: string
  hint?: ReactNode
  error?: string
  /** Spread the given props on the input, so the label and messages belong to it. */
  children: (control: ControlProps) => ReactNode
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId()
  const message = error || hint

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-body font-semibold">{label}</label>
      {children({ id, "aria-describedby": message ? `${id}-message` : undefined, "aria-invalid": error ? true : undefined })}
      {message && <p id={`${id}-message`} className={error ? "text-small text-bad" : "text-small text-muted-foreground"}>{message}</p>}
    </div>
  )
}
