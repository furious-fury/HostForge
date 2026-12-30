const key = "hostforge-name"

/**
 * The name from the last time this browser was signed in. The sign-in page is
 * public, so the server does not tell the name there.
 */
export const knownName = () => window.localStorage.getItem(key) ?? ""

export function rememberName(name: string) {
  if (name) window.localStorage.setItem(key, name)
  else window.localStorage.removeItem(key)
}

export const welcome = (name: string) => name && `Welcome back, ${name}`
