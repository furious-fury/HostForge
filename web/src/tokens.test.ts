import { describe, expect, it } from "vitest"

import css from "@/index.css?raw"
import { cn } from "@/lib/utils"
import { accents } from "@/theme-context"

// The checks from "Adding an accent" in docs/design-system.md, run on the
// colours in index.css.

function tokensOf(selector: string) {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`index.css has no ${selector}`)
  const block = css.slice(start, css.indexOf("}", start))
  return Object.fromEntries([...block.matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]))
}

function linear(hex: string) {
  return [1, 3, 5]
    .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
}

function mix(top: string, bottom: string, share: number) {
  const channels = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16))
  const below = channels(bottom)
  return "#" + channels(top).map((value, index) => Math.round(value * share + below[index] * (1 - share)).toString(16).padStart(2, "0")).join("")
}

function contrast(first: string, second: string) {
  const [dark, light] = [first, second]
    .map((hex) => {
      const [r, g, b] = linear(hex)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    })
    .sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
}

function oklab(hex: string) {
  const [r, g, b] = linear(hex)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459945 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function distance(first: string, second: string) {
  const to = oklab(second)
  return 100 * Math.hypot(...oklab(first).map((value, index) => value - to[index]))
}

const modes = [
  { mode: "light", base: tokensOf(":root"), accentSelector: (id: string) => `[data-accent="${id}"]` },
  { mode: "dark", base: tokensOf("\n.dark"), accentSelector: (id: string) => `.dark[data-accent="${id}"], .dark [data-accent="${id}"]` },
]

describe.each(modes)("$mode colours", ({ mode, base, accentSelector }) => {
  it.each(accents)("$label is readable and does not look like a status", ({ id }) => {
    const accent = tokensOf(accentSelector(id))

    expect(contrast(accent["accent-foreground"], accent.accent)).toBeGreaterThanOrEqual(4.5)
    // The main button with the mouse over it: the accent at 90%.
    for (const surface of ["background", "card"]) expect(contrast(accent["accent-foreground"], mix(accent.accent, base[surface], 0.9)), `hover on ${surface}`).toBeGreaterThanOrEqual(4.5)
    expect(contrast(accent["accent-mark"], base.card)).toBeGreaterThanOrEqual(3)
    for (const status of ["good", "warning", "bad"]) {
      expect(distance(accent["accent-mark"], base[status]), status).toBeGreaterThanOrEqual(12)
    }
  })

  it.each(["background", "sidebar", "tray", "card"])("text is readable on %s", (surface) => {
    expect(contrast(base.foreground, base[surface])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(base["muted-foreground"], base[surface])).toBeGreaterThanOrEqual(4.5)
  })

  // A light button is as white as the page, so its line is the only shape it has.
  it.runIf(mode === "light")("the second choice button stands out from the page", () => {
    for (const surface of ["background", "tray", "card"]) expect(contrast(base["button-border"], base[surface]), surface).toBeGreaterThanOrEqual(3)
  })

  it("status and button text is readable", () => {
    for (const status of ["good", "warning", "bad"]) {
      expect(contrast(base[status], base.card), status).toBeGreaterThanOrEqual(4.5)
      expect(contrast(base[status], base[`${status}-soft`]), `${status} pill`).toBeGreaterThanOrEqual(4.5)
      // The pill must stand out from what is behind it, also on a pale screen.
      for (const surface of ["card", "tray", "sidebar"]) expect(distance(base[`${status}-soft`], base[surface]), `${status} pill on ${surface}`).toBeGreaterThanOrEqual(7)
    }
    expect(contrast(base["primary-foreground"], base.primary)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(base.foreground, base.button)).toBeGreaterThanOrEqual(4.5)
    // A second-choice button shows its edge on a card.
    expect(contrast(base["button-border"], base.card)).toBeGreaterThanOrEqual(1.3)
  })
})

it("keeps a text size and a text colour in one class list", () => {
  expect(cn("text-small", "text-bad")).toBe("text-small text-bad")
  expect(cn("text-body text-foreground", "text-small")).toBe("text-foreground text-small")
})

it.each([["light", ":root"], ["dark", "\n.dark"]])("tells the browser to draw %s scrollbars", (scheme, selector) => {
  const start = css.indexOf(`${selector} {`)
  expect(css.slice(start, css.indexOf("}", start))).toContain(`color-scheme: ${scheme};`)
})
