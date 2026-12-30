import { type ComponentProps, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** Shows what you type when you ask. Browsers ignore autocomplete "off" here, and "new-password" stops the autofill. */
export function PasswordInput({ what, ...props }: { what: string } & Omit<ComponentProps<typeof Input>, "type">) {
  const [shown, setShown] = useState(false)
  return (
    <div className="flex gap-2">
      <Input {...props} type={shown ? "text" : "password"} autoComplete="new-password" autoCapitalize="none" spellCheck={false} className={shown ? "font-mono" : undefined} />
      <Button type="button" variant="quiet" aria-pressed={shown} aria-label={`Show the ${what}`} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</Button>
    </div>
  )
}
