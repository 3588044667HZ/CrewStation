import { describe, expect, test } from "bun:test"
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, generatePassword, passwordError } from "./lan-settings"

describe("lan settings", () => {
  test("generates a 24 character base64url password", () => {
    const password = generatePassword()
    expect(password).toHaveLength(24)
    expect(password).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  test("generates distinct passwords", () => {
    expect(new Set(Array.from({ length: 20 }, generatePassword)).size).toBe(20)
  })

  test("validates password length and characters", () => {
    expect(passwordError("a".repeat(MIN_PASSWORD_LENGTH - 1))).toContain("at least")
    expect(passwordError("a".repeat(MAX_PASSWORD_LENGTH + 1))).toContain("at most")
    expect(passwordError("bad\npassword")).toContain("printable ASCII")
    expect(passwordError("good-password")).toBeUndefined()
    expect(passwordError("a".repeat(MAX_PASSWORD_LENGTH))).toBeUndefined()
  })
})
