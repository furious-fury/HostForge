import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useState } from "react"
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom"

import { api, APIError, queryKeys } from "@/api"
import { BrandMark } from "@/components/brand-mark"
import { Field } from "@/components/field"
import { GithubLogoIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Copyable } from "@/dns-records"
import { goToGitHub, pageAfterGitHub, safePath } from "@/lib/github-sign-in"
import { isIPAddress } from "@/lib/setup"
import { ThemeSwitcher } from "@/theme-switcher"

const errors: Record<string, string> = {
  invalid_api_token: "This is not the admin secret of this server.",
  rate_limited: "Too many tries. Wait a minute, then try again.",
  login_code_invalid: "This link does not work any more. It works once, for 15 minutes.",
  github_sign_in_expired: "This sign-in took too long, or it started in another browser. Try again.",
  github_sign_in_failed: "GitHub did not answer. Try again.",
  github_not_connected: "GitHub is not connected to this server any more.",
  github_sign_in_required: "This server signs in with GitHub now. Load the page again.",
  unauthorized: "You were signed out before GitHub sent you back. Sign in, then link the account again.",
}

function signInError(error: Error) {
  if (!(error instanceof APIError)) return "HostForge does not answer. Check that the server is on, then try again."
  return errors[error.code] ?? "HostForge could not sign you in. Try again."
}

/** docs/ui-revamp-plan.md, screen 1. */
export function SignInScreen() {
  const [search] = useSearchParams()
  const { hash } = useLocation()
  const code = hash.slice(1)
  if (search.has("state")) return <BackFromGitHub code={search.get("code")} state={search.get("state")!} refused={search.get("error") === "access_denied"} />
  if (code) return <SignInLink key={code} code={code} moved={search.has("moved")} returnTo={search.get("returnTo")} />
  return <SignIn returnTo={safePath(search.get("returnTo"))} moved={search.has("moved")} />
}

const useMethods = () => useQuery({ queryKey: queryKeys.signInMethods, queryFn: ({ signal }) => api.signInMethods(window.location.origin, signal), retry: false })

/** What the session was before says nothing any more. */
function useEnter() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  return async (page: string) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.session })
    navigate(page, { replace: true })
  }
}

function SignInPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-svh flex-col bg-background text-foreground">
      <div className="flex justify-end p-4"><ThemeSwitcher /></div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 pt-2 pb-24">
        <div className="flex items-center gap-2.5"><BrandMark /><span className="text-body font-semibold">HostForge</span></div>
        <h1 className="text-title font-semibold tracking-tight">{title}</h1>
        {children}
      </div>
    </main>
  )
}

function SignIn({ returnTo, moved }: { returnTo: string; moved: boolean }) {
  const methods = useMethods()
  const github = useMutation({ mutationFn: () => goToGitHub({ returnTo }) })
  const { protocol, hostname } = window.location

  return (
    <SignInPage title="Sign in">
      {moved && <p className="text-body text-muted-foreground">HostForge has moved here. Sign in once more, because this is a new address.</p>}
      <Tray title={hostname}>
        {!methods.data
          ? methods.isError ? <LoadError what="the sign-in" onRetry={() => void methods.refetch()} /> : <LoadingRows label="Loading the sign-in" rows={1} />
          : methods.data.github
            ? (
              <div className="flex flex-col gap-2 p-3.5">
                <Button busy={github.isPending || github.isSuccess} onClick={() => github.mutate()}>{!github.isPending && !github.isSuccess && <GithubLogoIcon />}Sign in with GitHub</Button>
                {github.error && <p role="alert" className="text-body text-bad">{signInError(github.error)}</p>}
              </div>
            )
            : <SecretForm returnTo={returnTo} />}
      </Tray>
      {methods.data?.github && !methods.data.github_knows_address && <p className="text-small text-muted-foreground">This is a new address for GitHub. If GitHub shows an error, get in with the command below. Settings then says what to change on GitHub.</p>}
      <ServerCommand>{methods.data?.github ? "Locked out?" : "No secret?"} Run this on the server. It prints a link that signs you in.</ServerCommand>
      {protocol === "https:" && isIPAddress(hostname) && <p className="text-small text-muted-foreground">Your browser shows a warning here, because an IP address cannot have a public certificate. The connection is still encrypted. A dashboard address without the warning is the first step of the setup.</p>}
    </SignInPage>
  )
}

function ServerCommand({ children }: { children: ReactNode }) {
  return (
    <div className="text-small text-muted-foreground">
      <p>{children}</p>
      <p className="mt-0.5 font-mono text-foreground"><Copyable text="sudo hostforge login" /></p>
    </div>
  )
}

function SecretForm({ returnTo }: { returnTo: string }) {
  const [secret, setSecret] = useState("")
  const [shown, setShown] = useState(false)
  const enter = useEnter()
  const signIn = useMutation({ mutationFn: api.login, onSuccess: () => enter(returnTo) })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (secret.trim() && !signIn.isPending) signIn.mutate(secret)
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
      <Field label="Admin secret" error={signIn.error ? signInError(signIn.error) : undefined}>
        {(control) => (
          <div className="flex gap-2">
            <Input {...control} autoFocus type={shown ? "text" : "password"} value={secret} onChange={(event) => { setSecret(event.target.value); signIn.reset() }} autoComplete="current-password" autoCapitalize="none" spellCheck={false} className={shown ? "font-mono" : undefined} />
            <Button type="button" variant="quiet" aria-pressed={shown} aria-label="Show the admin secret" onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</Button>
          </div>
        )}
      </Field>
      <Button type="submit" busy={signIn.isPending} disabled={!secret.trim()}>Sign in</Button>
    </form>
  )
}

/**
 * The link from the server. It waits for a click, because it works once and a
 * chat that shows a preview of it opens it too. A move to another address
 * comes from this browser itself, so that one goes on without a click.
 */
function SignInLink({ code, moved, returnTo }: { code: string; moved: boolean; returnTo: string | null }) {
  const methods = useMethods()
  const enter = useEnter()
  const settingUp = methods.data && !methods.data.setup_finished
  const [asked, setAsked] = useState(moved)
  const use = useQuery({
    queryKey: ["sign-in-link", code],
    queryFn: async () => {
      await api.useSignInLink(code)
      await enter(returnTo ? safePath(returnTo) : settingUp ? "/setup" : "/")
      return true
    },
    enabled: asked,
    ...once,
  })

  if (use.error) return (
    <SignInPage title="This link did not work">
      <Tray title={window.location.hostname}>
        <EmptyState action={<span className="flex flex-wrap justify-center gap-2">{!(use.error instanceof APIError && use.error.status === 401) && <Button busy={use.isFetching} onClick={() => void use.refetch()}>Try again</Button>}<Button asChild variant="outline"><Link to="/login" replace>Go to the sign-in</Link></Button></span>}>{signInError(use.error)}</EmptyState>
      </Tray>
      <ServerCommand>Run this on the server for a new link.</ServerCommand>
    </SignInPage>
  )
  if (moved) return <SignInPage title="Your new address"><Tray running title="Signing you in"><LoadingRows label="Signing you in" rows={1} /></Tray></SignInPage>
  return (
    <SignInPage title="Sign in to this server">
      <Tray title={window.location.hostname}>
        <div className="flex flex-col gap-4 p-3.5">
          <p className="text-body text-muted-foreground">This link works once. {settingUp ? "Next, the setup opens." : "Every other browser is signed out."}</p>
          <Button busy={use.isFetching || use.isSuccess} disabled={methods.isPending} onClick={() => setAsked(true)}>Sign in</Button>
        </div>
      </Tray>
    </SignInPage>
  )
}

/** Runs once for each code, never by itself after that. */
const once = { retry: false, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false } as const

/** GitHub sends the browser here with a code, or with a state alone when somebody said no. */
function BackFromGitHub({ code, state, refused }: { code: string | null; state: string; refused: boolean }) {
  const queryClient = useQueryClient()
  const enter = useEnter()
  const finish = useQuery({
    queryKey: ["github-sign-in", state],
    queryFn: async () => {
      await api.finishGitHubSignIn(code!, state)
      await Promise.all([queryKeys.access, queryKeys.signInMethods].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      await enter(pageAfterGitHub())
      return true
    },
    enabled: Boolean(code),
    ...once,
  })
  const again = useMutation({ mutationFn: () => goToGitHub({ choose: true, returnTo: pageAfterGitHub() }) })
  const back = <Button asChild variant="outline"><Link to={pageAfterGitHub()} replace>Go back</Link></Button>

  if (finish.error instanceof APIError && finish.error.code === "github_account_refused") return (
    <SignInPage title="No access">
      <Tray title={window.location.hostname}>
        <EmptyState action={<Button busy={again.isPending || again.isSuccess} onClick={() => again.mutate()}>Use another account</Button>}>The GitHub account <strong className="font-semibold text-foreground">{finish.error.message}</strong> cannot use this server.</EmptyState>
        {again.error && <p role="alert" className="border-t p-3.5 text-body text-bad">{signInError(again.error)}</p>}
      </Tray>
      <ServerCommand>Is this your server? Run this on it. It prints a link that signs you in.</ServerCommand>
    </SignInPage>
  )
  if (!code) return (
    <SignInPage title="Nothing changed">
      <Tray title={window.location.hostname}><EmptyState action={back}>{refused ? "You stopped on GitHub." : "GitHub did not accept the sign-in from this address."}</EmptyState></Tray>
    </SignInPage>
  )
  if (finish.error) return (
    <SignInPage title="GitHub did not sign you in">
      <Tray title={window.location.hostname}><EmptyState action={back}>{signInError(finish.error)}</EmptyState></Tray>
      <ServerCommand>Locked out? Run this on the server. It prints a link that signs you in.</ServerCommand>
    </SignInPage>
  )
  return <SignInPage title="Sign in"><Tray running title="Signing you in"><LoadingRows label="Signing you in" rows={1} /></Tray></SignInPage>
}
