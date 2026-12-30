import { describe, expect, it } from "vitest"

import { isOpenToAll, readAddresses, shortAddress } from "@/lib/database-access"

describe("outside access", () => {
  it("reads addresses with or without a network, each one time", () => {
    expect(readAddresses("203.0.113.7, 10.0.0.0/8\n203.0.113.7/32 2001:db8::1")).toEqual(["203.0.113.7/32", "10.0.0.0/8", "2001:db8::1/128"])
  })

  it("shows a single address without its network", () => {
    expect(["203.0.113.7/32", "2001:db8::1/128", "2001:db8::/32", "10.0.0.0/8"].map(shortAddress)).toEqual(["203.0.113.7", "2001:db8::1", "2001:db8::/32", "10.0.0.0/8"])
  })

  it("knows when the whole internet can connect", () => {
    expect(isOpenToAll(["203.0.113.7/32"])).toBe(false)
    expect(isOpenToAll(["203.0.113.7/32", "0.0.0.0/0"])).toBe(true)
  })
})
