import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, it } from "vitest"

import { readAccent, readMode } from "@/theme-context"
import { ThemeProvider } from "@/theme-provider"
import { ThemeSwitcher } from "@/theme-switcher"

beforeEach(() => window.localStorage.clear())

it.each([
  ["ocean", "cobalt"],
  ["indigo", "cobalt"],
  ["cyan", "sky"],
  ["violet", "violet"],
  ["rose", "pink"],
  ["forest", "lime"],
  ["amber", "lime"],
  ["neutral", "lime"],
  ["constructor", "lime"],
  [null, "lime"],
])("reads the saved accent %s as %s", (saved, accent) => {
  expect(readAccent(saved)).toBe(accent)
})

it("follows the system when the saved theme is not known", () => {
  expect(readMode("dark")).toBe("dark")
  expect(readMode("sepia")).toBe("system")
})

it("applies and saves the chosen theme and accent", async () => {
  const user = userEvent.setup()
  window.localStorage.setItem("hostforge-accent", "rose")
  render(<ThemeProvider><ThemeSwitcher /></ThemeProvider>)
  expect(document.documentElement).toHaveAttribute("data-accent", "pink")

  await user.click(screen.getByRole("button", { name: "Choose theme and accent color" }))
  expect(screen.getByRole("button", { name: "Pink" })).toHaveAttribute("aria-pressed", "true")
  await user.click(screen.getByRole("button", { name: "Sky" }))
  await user.click(screen.getByRole("button", { name: "Dark" }))

  expect(document.documentElement).toHaveAttribute("data-accent", "sky")
  expect(document.documentElement).toHaveClass("dark")
  expect(window.localStorage.getItem("hostforge-accent")).toBe("sky")
  expect(window.localStorage.getItem("hostforge-theme")).toBe("dark")
})
