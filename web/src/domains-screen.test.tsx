import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, type ListedDomainDTO } from "@/api"
import { DomainsScreen } from "@/domains-screen"

const at = "2026-07-01T00:00:00Z"
const domain = (name: string, change: Partial<ListedDomainDTO> = {}): ListedDomainDTO => ({
  id: name, domain_name: name, url: `https://${name}`, kind: "custom", ssl_status: "ACTIVE", publish_state: "published",
  application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production", service_id: "web", service_name: "web",
  created_at: at, updated_at: at, ...change,
})
const good = domain("shop.example.com")
const free = domain("web.203-0-113-7.sslip.io", { kind: "platform", url: "http://web.203-0-113-7.sslip.io", ssl_status: "PENDING", application_id: "blog", application_name: "Blog", environment_id: "staging", environment_name: "Staging", service_name: "site" })
const noCertificate = domain("old.example.com", { ssl_status: "ERROR" })
const notRouted = domain("bad.example.com", { publish_state: "invalid" })

function open(domains = [good, free, noCertificate, notRouted]) {
  vi.spyOn(api, "allDomains").mockResolvedValue({ domains })
  return show()
}

function show() {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><DomainsScreen /></QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const addresses = async () => (await screen.findAllByRole("rowheader")).map((cell) => within(cell).getAllByRole("link")[0].getAttribute("href"))
const row = async (name: string) => within((await screen.findByTitle(name)).closest("tr")!)

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); Element.prototype.scrollIntoView = vi.fn(); Element.prototype.hasPointerCapture = vi.fn(() => false) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("All domains", () => {
  it("puts the broken ones first, then the ones that wait", async () => {
    open()
    expect(await addresses()).toEqual([noCertificate.url, notRouted.url, free.url, good.url])
    expect(screen.getByText("2 of 4 with a problem")).toBeInTheDocument()
  })

  it("shows what is wrong and links to the fix", async () => {
    open()
    const broken = await row("old.example.com")
    expect(broken.getByText("Yes")).toBeInTheDocument()
    expect(broken.getByText("Failed")).toBeInTheDocument()
    expect(broken.getByRole("link", { name: "See how to fix it" })).toHaveAttribute("href", "/projects/shop/production/web/domains")
    const works = await row("shop.example.com")
    expect(works.getByText("Active")).toBeInTheDocument()
    expect(works.queryByRole("link", { name: "See how to fix it" })).not.toBeInTheDocument()
    const waits = await row("web.203-0-113-7.sslip.io")
    for (const text of ["Free address", "Blog", "Staging", "Waiting"]) expect(waits.getByText(text)).toBeInTheDocument()
    expect(waits.getByRole("link", { name: "site" })).toHaveAttribute("href", "/projects/blog/staging/web/domains")
  })

  it("does not wait for a certificate on a local name", async () => {
    open([free, domain("web-shop.localhost", { url: "http://web-shop.localhost", ssl_status: "PENDING" })])
    expect((await row("web-shop.localhost")).getByText("Not needed")).toBeInTheDocument()
    expect(await addresses()).toEqual([free.url, "http://web-shop.localhost"])
  })

  it("filters by kind and by words", async () => {
    const user = open()
    await user.click(await screen.findByRole("combobox", { name: "Kind of address" }))
    await user.click(await screen.findByRole("option", { name: "Free" }))
    expect(await addresses()).toEqual([free.url])
    expect(screen.getByText("1 of 4")).toBeInTheDocument()
    await user.type(screen.getByRole("searchbox"), "shop")
    await user.click(screen.getByRole("button", { name: "Show all domains" }))
    expect(await addresses()).toHaveLength(4)
    await user.type(screen.getByRole("searchbox"), "blog")
    expect(await addresses()).toEqual([free.url])
  })

  it("says where an address comes from when there is none", async () => {
    open([])
    expect(await screen.findByText(/An app gets a free one with its first deploy/)).toBeInTheDocument()
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument()
  })

  it("says that the list did not load", async () => {
    vi.spyOn(api, "allDomains").mockRejectedValue(new Error("down"))
    show()
    expect(await screen.findByText(/your domains/)).toBeInTheDocument()
    expect(screen.queryByText(/No addresses yet/)).not.toBeInTheDocument()
  })
})
