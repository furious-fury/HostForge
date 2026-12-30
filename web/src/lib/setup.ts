import type { GitHubInstallationDTO, OnboardingDTO } from "@/api"

export type SetupStep = { label: "Address" | "GitHub" | "First app"; next: string; done: boolean }

export function hasRepositories(accounts: readonly GitHubInstallationDTO[] = []) {
  return accounts.some(({ suspended }) => !suspended)
}

/** The steps from a new server to a live app. A computer of a developer needs no address, so it has two. */
export function setupSteps({ address, address_set, finished }: OnboardingDTO, githubReady: boolean): SetupStep[] {
  return [
    ...(address || !address_set ? [{ label: "Address" as const, next: "Choose an address", done: address_set }] : []),
    { label: "GitHub", next: "Connect GitHub", done: githubReady },
    { label: "First app", next: "Deploy your first app", done: finished },
  ]
}

/** A dashboard on your own computer. The internet cannot reach it. */
export function isLocalHost(hostname: string) {
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "[::1]"
}

export function isIPAddress(hostname: string) {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.startsWith("[")
}
