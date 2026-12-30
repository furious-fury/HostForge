import { PublicPartPicker } from "@/compose-parts"
import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { Input } from "@/components/ui/input"
import { buildDefaults, type BuildErrors, type BuildText } from "@/lib/build"

const runtimes = [{ value: "auto", label: "Work it out" }, { value: "bun", label: "Bun" }]
const waysToRun = [{ value: "auto", label: "A normal build" }, { value: "bun", label: "A normal build with Bun" }, { value: "compose", label: "Docker Compose" }]
const worksItOut = "HostForge works it out"

type BuildFieldsProps = {
  text: BuildText
  errors: BuildErrors
  onChange: (change: Partial<BuildText>) => void
  /** The form for a new app has Docker Compose, its part and its port in other places. */
  adding?: boolean
  /** The parts in the Compose file. */
  parts?: readonly string[]
  runtimeError?: string
}

/** How HostForge builds and starts an app. Add a service and the settings of an app share these. */
export function BuildFields({ text, errors, onChange, adding = false, parts = [], runtimeError }: BuildFieldsProps) {
  const compose = text.runtime === "compose"
  const runtimeLabel = adding ? "Runtime" : "Run it with"
  const field = (key: keyof BuildText, label: string, more: { hint?: string; placeholder?: string; numeric?: boolean } = {}) => (
    <Field label={label} hint={more.hint} error={errors[key]}>
      {(control) => <Input {...control} value={text[key]} onChange={(event) => onChange({ [key]: event.target.value })} placeholder={more.placeholder} inputMode={more.numeric ? "numeric" : undefined} autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" />}
    </Field>
  )
  return (
    <>
      {field("root_directory", "Root folder", { placeholder: "The top of the repository", hint: "Only for a repository with more than one app." })}
      {!(compose && adding) && <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-body font-semibold">{runtimeLabel}</p>
        <AppSelect aria-label={runtimeLabel} options={adding ? runtimes : waysToRun} value={text.runtime} onValueChange={(runtime) => onChange({ runtime })} className="w-full" />
        {runtimeError && <p role="alert" className="text-small text-bad">{runtimeError}</p>}
      </div>}
      {compose && !adding && <PublicPartPicker parts={parts} value={text.public_part} onChange={(public_part) => onChange({ public_part })} />}
      {!(compose && adding) && field("internal_port", "Port", { placeholder: buildDefaults.internal_port, numeric: true, hint: compose ? "The part with the address listens here." : "Your app listens here. It also gets this number as PORT." })}
      {!compose && field("install_cmd", "Install command", { placeholder: worksItOut })}
      {!compose && field("build_cmd", "Build command", { placeholder: worksItOut })}
      {!compose && field("start_cmd", "Start command", { placeholder: worksItOut })}
      {field("health_check_path", "Health check path", { placeholder: buildDefaults.health_check_path, hint: "A new version goes live only when this path answers." })}
    </>
  )
}
