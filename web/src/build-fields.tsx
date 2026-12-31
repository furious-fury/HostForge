import { PublicPartPicker } from "@/compose-parts"
import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { Input } from "@/components/ui/input"
import { buildDefaults, type BuildErrors, type BuildText } from "@/lib/build"

const buildTypes = [
  { value: "auto", label: "Automatic", hint: "HostForge finds your language, or uses your Dockerfile." },
  { value: "bun", label: "Bun", hint: "For a JavaScript app that runs on Bun." },
  { value: "compose", label: "Docker Compose", hint: "Runs every part in your Compose file." },
]
const worksItOut = "HostForge works it out"

export function BuildTypePicker({ value, onChange, error }: { value: string; onChange: (type: string) => void; error?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-body font-semibold">Build type</p>
      <AppSelect aria-label="Build type" options={buildTypes} value={value} onValueChange={onChange} className="w-full" />
      {error ? <p role="alert" className="text-small text-bad">{error}</p> : <p className="text-small text-muted-foreground">{buildTypes.find((type) => type.value === value)?.hint}</p>}
    </div>
  )
}

type TextFieldProps = { name: keyof BuildText; label: string; text: BuildText; errors: BuildErrors; onChange: (change: Partial<BuildText>) => void; hint?: string; placeholder?: string; numeric?: boolean }

function TextField({ name, label, text, errors, onChange, hint, placeholder, numeric }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={errors[name]}>
      {(control) => <Input {...control} value={text[name]} onChange={(event) => onChange({ [name]: event.target.value })} placeholder={placeholder} inputMode={numeric ? "numeric" : undefined} autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" />}
    </Field>
  )
}

/** Where the Compose file is. */
export function ComposePlaceFields({ found, ...form }: Pick<BuildFieldsProps, "text" | "errors" | "onChange"> & { found?: string }) {
  return (
    <>
      <TextField {...form} name="root_directory" label="Root folder" placeholder="The top of the repository" hint="Only for a repository with more than one app." />
      <TextField {...form} name="compose_file" label="Compose file" placeholder="HostForge looks for it" hint={found ? `Found ${found}.` : "The path from the root folder, such as deploy/compose.yml."} />
    </>
  )
}

type BuildFieldsProps = {
  text: BuildText
  errors: BuildErrors
  onChange: (change: Partial<BuildText>) => void
  /** The form for a new app has the build type, the part and its port in other places. */
  adding?: boolean
  /** The parts in the Compose file. */
  parts?: readonly string[]
  /** The Compose file that HostForge found. */
  found?: string
  runtimeError?: string
}

/** How HostForge builds and starts an app. Add a service and the settings of an app share these. */
export function BuildFields({ text, errors, onChange, adding = false, parts = [], found, runtimeError }: BuildFieldsProps) {
  const compose = text.runtime === "compose"
  const field = (key: keyof BuildText, label: string, more: { hint?: string; placeholder?: string; numeric?: boolean } = {}) => (
    <TextField name={key} label={label} text={text} errors={errors} onChange={onChange} {...more} />
  )
  return (
    <>
      {!compose && field("root_directory", "Root folder", { placeholder: "The top of the repository", hint: "Only for a repository with more than one app." })}
      {!adding && <BuildTypePicker value={text.runtime} onChange={(runtime) => onChange({ runtime })} error={runtimeError} />}
      {compose && !adding && <ComposePlaceFields text={text} errors={errors} onChange={onChange} found={found} />}
      {compose && !adding && <PublicPartPicker parts={parts} value={text.public_part} onChange={(public_part) => onChange({ public_part })} />}
      {!(compose && adding) && field("internal_port", "Port", { placeholder: buildDefaults.internal_port, numeric: true, hint: compose ? "The part with the address listens here." : "Your app listens here. It also gets this number as PORT." })}
      {!compose && field("install_cmd", "Install command", { placeholder: worksItOut })}
      {!compose && field("build_cmd", "Build command", { placeholder: worksItOut })}
      {!compose && field("start_cmd", "Start command", { placeholder: worksItOut })}
      {!compose && field("pre_deploy_command", "Command before each deploy", { placeholder: "Such as npx prisma migrate deploy", hint: "Runs once, before a new version goes live. If it fails, the old version stays." })}
      {field("health_check_path", "Health check path", { placeholder: buildDefaults.health_check_path, hint: "A new version goes live only when this path answers." })}
    </>
  )
}
