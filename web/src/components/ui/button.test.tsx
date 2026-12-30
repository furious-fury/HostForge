import { render, screen } from "@testing-library/react"
import { expect, it } from "vitest"

import { Button } from "@/components/ui/button"

const variants = ["default", "outline", "quiet", "ghost", "destructive"] as const

it("gives the accent only to the main button", () => {
  render(<>{variants.map((variant) => <Button key={variant} variant={variant}>{variant}</Button>)}</>)

  const filled = screen.getAllByRole("button").filter((button) => button.classList.contains("bg-accent"))
  expect(filled.map((button) => button.textContent)).toEqual(["default"])
})

it.each(variants)("turns %s grey when it is off, not see-through", (variant) => {
  render(<Button variant={variant} disabled>Save</Button>)

  const classes = screen.getByRole("button").className
  expect(classes).toContain("disabled:not-aria-busy:bg-tray")
  expect(classes).toContain("disabled:not-aria-busy:text-muted-foreground")
  expect(classes).not.toContain("disabled:opacity")
})
