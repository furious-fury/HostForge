import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"

import { api, APIError, queryKeys } from "@/api"
import { BrandMark } from "@/components/brand-mark"
import { Field } from "@/components/field"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isIPAddress } from "@/lib/setup"
import { ThemeSwitcher } from "@/theme-switcher"

/** Only a page of this dashboard. "//example.com" also starts with a slash, but it is another site. */
function safePath(path: string | null) {
  return path && /^\/(?![/\\])/.test(path) ? path : "/"
}

function signInError(error: Error) {
  if (!(error instanceof APIError)) return "HostForge does not answer. Check that the server is on, then try again."
  if (error.status === 401) return "This is not the admin secret of this server."
  if (error.status === 429) return "Too many tries. Wait a minute, then try again."
  return "HostForge could not sign you in. Try again."
}

/** docs/ui-revamp-plan.md, screen 1. */
export function SignInScreen() {
  const [secret, setSecret] = useState("")
  const [shown, setShown] = useState(false)
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const signIn = useMutation({
    mutationFn: api.login,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.session })
      navigate(safePath(search.get("returnTo")), { replace: true })
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (secret.trim() && !signIn.isPending) signIn.mutate(secret)
  }
  const { protocol, hostname } = window.location

  return (
    <main className="flex min-h-svh flex-col bg-background text-foreground">
      <div className="flex justify-end p-4"><ThemeSwitcher /></div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 pt-2 pb-24">
        <div className="flex items-center gap-2.5"><BrandMark /><span className="text-body font-semibold">HostForge</span></div>
        <h1 className="text-title font-semibold tracking-tight">Sign in</h1>
        {search.has("moved") && <p className="text-body text-muted-foreground">HostForge has moved here. Sign in once more, because this is a new address.</p>}
        <Tray title={hostname}>
          <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
            <Field label="Admin secret" error={signIn.error ? signInError(signIn.error) : undefined} hint="You chose it when you installed HostForge.">
              {(control) => (
                <div className="flex gap-2">
                  <Input {...control} autoFocus type={shown ? "text" : "password"} value={secret} onChange={(event) => { setSecret(event.target.value); signIn.reset() }} autoComplete="current-password" autoCapitalize="none" spellCheck={false} className={shown ? "font-mono" : undefined} />
                  <Button type="button" variant="quiet" aria-pressed={shown} aria-label="Show the admin secret" onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</Button>
                </div>
              )}
            </Field>
            <Button type="submit" busy={signIn.isPending} disabled={!secret.trim()}>Sign in</Button>
          </form>
        </Tray>
        <p className="text-small text-muted-foreground">Lost it? On the server, it is <code className="font-mono wrap-anywhere">HOSTFORGE_API_TOKEN</code> in <code className="font-mono wrap-anywhere">/etc/hostforge/hostforge.env</code>.</p>
        {protocol === "https:" && isIPAddress(hostname) && <p className="text-small text-muted-foreground">Your browser shows a warning here, because an IP address cannot have a public certificate. The connection is still encrypted. A dashboard address without the warning is the first step of the setup.</p>}
      </div>
    </main>
  )
}
