# passkey Abstract
Owns the passkeys a member signs in with: adding one, signing in with it, and taking it away.

## Rules
- Off until `security.passkey.rpId` is set; nothing then reads this table or loads the WebAuthn library.
- A passkey stands beside another way in, never alone: an account without an account id or a phone cannot add one, so the last passkey can always be removed.
- Adding asks for a sign-in of the last ten minutes or the password; a session an administrator opened as the member never adds one.
- An administrator sees and removes a member's passkeys, and cannot add one or sign in with one.
- A password reset removes none; its mail names those that still sign in.
