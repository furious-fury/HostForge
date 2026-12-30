import { useMutation } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useRef, useState } from "react"

import type { EnvironmentVariableDTO } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { CopyButton } from "@/components/copy-button"
import { Field } from "@/components/field"
import { PencilSimpleIcon, PlusIcon, TrashIcon, UploadSimpleIcon } from "@/components/icons"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { envExample, type EnvFileEntry, envKey, envKeyError, MAX_ENV_FILE_BYTES, parseEnvFile } from "@/env-file"
import { textLink } from "@/lib/links"
import { cn } from "@/lib/utils"

export type OpenForm = { kind: "add" } | { kind: "replace"; name: string } | { kind: "import" }

type Open = { onOpen: (form: OpenForm) => void }

/** For the empty list. */
export function AddVariables({ onOpen }: Open) {
  return <span className="flex flex-wrap justify-center gap-2"><Button variant="outline" onClick={() => onOpen({ kind: "add" })}><PlusIcon />Add variable</Button><Button variant="outline" onClick={() => onOpen({ kind: "import" })}><UploadSimpleIcon />Import .env</Button></span>
}

/** Above the list. */
export function VariableTools({ names, onOpen }: Open & { names: string[] }) {
  return (
    <div className="flex flex-wrap gap-2 border-b p-2">
      <Button variant="quiet" onClick={() => onOpen({ kind: "add" })} className="px-3"><PlusIcon />Add variable</Button>
      <Button variant="quiet" onClick={() => onOpen({ kind: "import" })} className="px-3"><UploadSimpleIcon />Import .env</Button>
      <CopyButton text={envExample(names)} label="Copy the names">Copy names</CopyButton>
    </div>
  )
}

export function VariableButtons({ name, busy, warning, onReplace, onDelete }: { name: string; busy: boolean; warning: string; onReplace: () => void; onDelete: () => void }) {
  return (
    <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start">
      <Button variant="ghost" size="icon" title="Replace" aria-label={`Replace ${name}`} onClick={onReplace}><PencilSimpleIcon /></Button>
      <ConfirmationAction destructive title={`Delete ${name}?`} description={warning} confirmLabel="Delete" onConfirm={onDelete} trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete ${name}`} disabled={busy}><TrashIcon /></Button>} />
    </span>
  )
}

/** The form that is open now. It closes when everything is saved. */
export function VariableForms({ form, onSave, ...props }: FormProps & { form?: OpenForm }) {
  if (!form) return null
  const save = async (entries: EnvFileEntry[]) => {
    await onSave(entries)
    props.onClose()
  }
  if (form.kind === "import") return <ImportForm {...props} onSave={save} />
  const replaces = form.kind === "replace" ? form.name : undefined
  return <VariableForm key={replaces ?? "new"} {...props} replaces={replaces} onSave={save} />
}

type FormProps = {
  existing: EnvironmentVariableDTO[]
  /** Throws when something was not saved. */
  onSave: (entries: EnvFileEntry[]) => Promise<void>
  onClose: () => void
}

function VariableForm({ existing, onSave, onClose, replaces }: FormProps & { replaces?: string }) {
  const [name, setName] = useState(replaces ?? "")
  const [value, setValue] = useState("")
  const save = useMutation({ mutationFn: onSave })
  const key = envKey(name)
  const wrong = key ? envKeyError(key) : undefined
  const known = existing.some((item) => item.key === key)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate([{ key, value }])
  }

  return (
    <Tray title={replaces ? `Replace ${replaces}` : "Add a variable"}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
        <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Field label="Name" error={wrong && sentence(wrong)} hint={known && !replaces ? "This replaces the value you have now." : undefined}>
            {(control) => <Input {...control} autoFocus={!replaces} readOnly={Boolean(replaces)} value={name} onChange={(event) => setName(event.target.value)} placeholder="API_KEY" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono" />}
          </Field>
          {/* As high as the name. It grows for a value of more lines, such as a key file. */}
          <Field label="Value" hint="You cannot read it here after you save it.">
            {(control) => <Textarea {...control} autoFocus={Boolean(replaces)} rows={1} value={value} onChange={(event) => setValue(event.target.value)} autoComplete="off" spellCheck={false} className="field-sizing-content max-h-60 min-h-(--control) resize-none py-2.5 font-mono max-md:py-2.25" />}
          </Field>
        </div>
        <SaveRow error={save.error} busy={save.isPending} disabled={!key || Boolean(wrong) || !value} label={known ? "Replace value" : "Save variable"} onClose={onClose} />
      </form>
    </Tray>
  )
}

function ImportForm({ existing, onSave, onClose }: FormProps) {
  const [text, setText] = useState("")
  const save = useMutation({ mutationFn: onSave })
  const { entries } = parseEnvFile(text)

  return (
    <form onSubmit={(event) => { event.preventDefault(); save.mutate(entries) }}>
      <EnvFileTray title="Import .env" autoFocus tall text={text} onChange={setText} replaced={existing.map(({ key }) => key)}>
        <SaveRow error={save.error} busy={save.isPending} disabled={!entries.length} label={entries.length > 1 ? `Save ${entries.length} variables` : "Save variable"} onClose={onClose} />
      </EnvFileTray>
    </form>
  )
}

type EnvFileTrayProps = {
  title: string
  text: string
  onChange: (text: string) => void
  /** Room for a whole file. Without it, the box is two lines and grows with the text. */
  tall?: boolean
  autoFocus?: boolean
  hint?: string
  /** Names that have a value now. */
  replaced?: string[]
  children?: ReactNode
}

/** The lines of a .env file, typed, pasted or from a file, with what is wrong in them. */
export function EnvFileTray({ title, text, onChange, tall, autoFocus, hint = "One NAME=value on each line.", replaced = [], children }: EnvFileTrayProps) {
  const [fileError, setFileError] = useState("")
  const file = useRef<HTMLInputElement>(null)
  const { entries, errors } = parseEnvFile(text)
  const replaces = entries.map(({ key }) => key).filter((key) => replaced.includes(key))
  const read = async (chosen?: File) => {
    if (!chosen) return
    const tooLarge = chosen.size > MAX_ENV_FILE_BYTES
    setFileError(tooLarge ? "This file is larger than 1 MB." : "")
    if (!tooLarge) onChange(await chosen.text())
  }

  return (
    <Tray title={title} aside={<button type="button" onClick={() => file.current?.click()} className={textLink}>Choose a file</button>}>
      <div className="flex flex-col gap-4 p-3.5">
        <input ref={file} type="file" aria-label=".env file" hidden onChange={(event) => { void read(event.target.files?.[0]); event.currentTarget.value = "" }} />
        <Field label="Lines" error={fileError || undefined} hint={hint}>
          {(control) => <Textarea {...control} autoFocus={autoFocus} value={text} onChange={(event) => onChange(event.target.value)} placeholder={"API_KEY=...\nMAIL_FROM=shop@example.com"} autoComplete="off" spellCheck={false} className={cn("field-sizing-content max-h-96 font-mono whitespace-pre", tall ? "min-h-48" : "min-h-0")} />}
        </Field>
        <div role="status" className="text-body empty:hidden">
          {errors.length > 0 && (
            <ul className="text-bad">
              {errors.slice(0, 5).map(({ line, message }) => <li key={`${line}${message}`}>{line ? `Line ${line}: ${message}.` : sentence(message)}</li>)}
              {errors.length > 5 && <li>And {errors.length - 5} more.</li>}
            </ul>
          )}
          {entries.length > 0 && <p>{entries.length === 1 ? "1 variable is" : `${entries.length} variables are`} ready.{replaces.length > 0 && ` This replaces ${replaces.join(", ")}.`}</p>}
        </div>
        {children}
      </div>
    </Tray>
  )
}

function sentence(message: string) {
  return `${message[0].toUpperCase()}${message.slice(1)}.`
}

function SaveRow({ error, busy, disabled, label, onClose }: { error: Error | null; busy: boolean; disabled: boolean; label: string; onClose: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" busy={busy} disabled={disabled}>{label}</Button>
      <Button type="button" variant="quiet" onClick={onClose}>Cancel</Button>
      {error && <p role="alert" className="w-full text-body text-bad">Not everything is saved. {error.message}</p>}
    </div>
  )
}
