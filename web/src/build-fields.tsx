import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { Input } from "@/components/ui/input"
import { buildDefaults, type BuildErrors, type BuildText } from "@/lib/build"

const runtimes = [{ value: "auto", label: "Work it out" }, { value: "bun", label: "Bun" }]
const worksItOut = "HostForge works it out"

/** How HostForge builds and starts an app. Add a service and the settings of an app share these. */
export function BuildFields({ text, errors, onChange }: { text: BuildText; errors: BuildErrors; onChange: (change: Partial<BuildText>) => void }) {
  const field = (key: keyof BuildText, label: string, more: { hint?: string; placeholder?: string; numeric?: boolean } = {}) => (
    <Field label={label} hint={more.hint} error={errors[key]}>
      {(control) => <Input {...control} value={text[key]} onChange={(event) => onChange({ [key]: event.target.value })} placeholder={more.placeholder} inputMode={more.numeric ? "numeric" : undefined} autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" />}
    </Field>
  )
  return (
    <>
      {field("root_directory", "Root folder", { placeholder: "The top of the repository", hint: "Only for a repository with more than one app." })}
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-body font-semibold">Runtime</p>
        <AppSelect aria-label="Runtime" options={runtimes} value={text.runtime} onValueChange={(runtime) => onChange({ runtime })} className="w-full" />
      </div>
      {field("internal_port", "Port", { placeholder: buildDefaults.internal_port, numeric: true, hint: "Your app listens here. It also gets this number as PORT." })}
      {field("install_cmd", "Install command", { placeholder: worksItOut })}
      {field("build_cmd", "Build command", { placeholder: worksItOut })}
      {field("start_cmd", "Start command", { placeholder: worksItOut })}
      {field("health_check_path", "Health check path", { placeholder: buildDefaults.health_check_path, hint: "A new version goes live only when this path answers." })}
    </>
  )
}
