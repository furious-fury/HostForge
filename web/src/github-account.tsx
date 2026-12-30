import { useMutation, useQuery } from "@tanstack/react-query"

import { api, queryKeys } from "@/api"
import { GithubLogoIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Copyable } from "@/dns-records"
import { errorText } from "@/lib/format"
import { appSettings, callbackURL, goToGitHub } from "@/lib/github-sign-in"
import { textLink } from "@/lib/links"
import { rememberName } from "@/lib/owner-name"

export const useAccess = () => useQuery({
  queryKey: queryKeys.access,
  queryFn: async ({ signal }) => {
    const access = await api.access(signal)
    rememberName(access.name)
    return access
  },
})

/** False while GitHub would answer a sign-in from this address with an error. */
export function useGitHubKnowsAddress() {
  const methods = useQuery({ queryKey: queryKeys.signInMethods, queryFn: ({ signal }) => api.signInMethods(window.location.origin, signal) })
  return methods.data?.github_knows_address
}

/** What to change by hand, because an app cannot change its own list on GitHub. */
export function AddressForGitHub({ slug }: { slug?: string }) {
  return (
    <div className="border-t p-3.5 text-body">
      <p className="max-w-prose">GitHub does not know this address yet. <a href={appSettings(slug)} target="_blank" rel="noreferrer" className={textLink}>Open the app on GitHub</a>, press "Add Callback URL", add the address below, and save. Then come back and try it.</p>
      <p className="mt-1 font-mono text-small"><Copyable text={callbackURL()} /></p>
    </div>
  )
}

type LinkGitHubProps = { returnTo: string; label: string; choose?: boolean; variant?: "default" | "outline" }

/** Goes to GitHub and links the account that says yes there. */
export function LinkGitHub({ returnTo, label, choose, variant = "default" }: LinkGitHubProps) {
  const go = useMutation({ mutationFn: () => goToGitHub({ link: true, choose, returnTo }) })
  return (
    <>
      <Button variant={variant} busy={go.isPending || go.isSuccess} onClick={() => go.mutate()}>{!go.isPending && !go.isSuccess && <GithubLogoIcon />}{label}</Button>
      {go.error && <p role="alert" className="w-full text-body text-bad">Could not open GitHub. {errorText(go.error)}</p>}
    </>
  )
}
