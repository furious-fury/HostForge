// The first match counts: Edge also says Chrome, and Chrome also says Safari.
const browsers = [["Edge", /Edg(e|A|iOS)?\//], ["Opera", /OPR\//], ["Firefox", /(Firefox|FxiOS)\//], ["Chrome", /(Chrome|CriOS)\//], ["Safari", /Safari\//]] as const
const systems = [["iPhone", /iPhone/], ["iPad", /iPad/], ["Android", /Android/], ["Windows", /Windows/], ["ChromeOS", /CrOS/], ["Mac", /Mac OS X|Macintosh/], ["Linux", /Linux/]] as const

/** "Chrome on Windows", from what a browser says about itself. */
export function deviceName(userAgent: string) {
  const find = (list: readonly (readonly [string, RegExp])[]) => list.find(([, pattern]) => pattern.test(userAgent))?.[0]
  const browser = find(browsers)
  const system = find(systems)
  if (browser && system) return `${browser} on ${system}`
  return browser ?? system ?? "Unknown browser"
}
