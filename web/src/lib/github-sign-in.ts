import { api } from "@/api"

const returnKey = "hostforge-after-github"

/** Only a page of this dashboard. "//example.com" also starts with a slash, but it is another site. */
export function safePath(path: string | null) {
  return path && /^\/(?![/\\])/.test(path) ? path : "/"
}

type Trip = {
  /** Links the account to this server, instead of signing in with it. */
  link?: boolean
  /** Lets GitHub ask which account to use. */
  choose?: boolean
  /** The page to open afterwards. GitHub cannot carry it, so this tab keeps it. */
  returnTo: string
}

/** Leaves for GitHub, which sends the browser back to /login with a code. */
export async function goToGitHub({ link = false, choose = false, returnTo }: Trip) {
  const { url } = await api.startGitHubSignIn({ link, choose_account: choose })
  window.sessionStorage.setItem(returnKey, returnTo)
  window.location.assign(url)
  return true
}

export function pageAfterGitHub() {
  return safePath(window.sessionStorage.getItem(returnKey))
}

/** The address that GitHub must have in its list of callback URLs. */
export const callbackURL = (origin = window.location.origin) => `${origin}/login`

/** HostForge makes the app in a personal account, so its settings are here. */
export const appSettings = (slug = "") => `https://github.com/settings/apps/${slug}`

/** Where a browser goes when HostForge gets another address. The code signs it in there, once. */
export function movedURL(address: string, code: string | undefined, returnTo: string) {
  return `https://${address}/login?returnTo=${encodeURIComponent(returnTo)}&moved=1${code ? `#${code}` : ""}`
}
