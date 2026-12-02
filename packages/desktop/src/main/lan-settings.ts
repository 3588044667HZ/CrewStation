import { randomBytes } from "node:crypto"

export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 128

export function generatePassword() {
  return randomBytes(18).toString("base64url")
}

export function passwordError(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be at most ${MAX_PASSWORD_LENGTH} characters`
  }
  if (!/^[\x20-\x7E]+$/.test(password)) {
    return "Password must use printable ASCII characters"
  }
}
