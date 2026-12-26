---
"akanjs": patch
"@akanjs/devkit": patch
---

In `libs/shared`, a member can sign in with a passkey: a fingerprint, a face or the screen lock instead of the password.

- It is off until the app names its domain: `security: { …, passkey: { rpId: "example.com" } }` in the server env. Choose
  it once, since a passkey works for that domain alone. A server given an address, a port or an IP there does not start.
- Put `<Passkey.Zone.Signin redirect="/me" />` under the sign-in form and `<Passkey.Zone.Self init={…} />` on a page of
  the account. The form's first field also offers the device's passkeys by itself.
- Nobody is locked out by a lost device. Only an account with an account id or a phone number adds a passkey, and its
  other ways in stay as they are. An administrator can see and remove a member's passkeys, not add or use one.
- Adding and removing a passkey asks for a sign-in of the last ten minutes or the password, and sends a mail to the
  member's confirmed address. A new password removes none, whoever sets it, and a mail says which still sign in.
- An administrator who changes the address or phone number an account has removes its passkeys, and the console says so
  before it is saved: the account may be another person's from then on. The member stays signed in, unless the
  administrator ticks the new box "This account goes to another person". The password stays either way.
- A member who leaves, or whom an administrator removes, signs in with none from that moment on. With
  `leave: { purgeAfterDays: 30 }` their passkeys are deleted within the hour, names and all.
- Browsers only: an iOS, Android or desktop app shows nothing of it yet.

Taking the new `libs/shared` adds the package `@simplewebauthn/server` and a table `passkey`, which stays empty while
passkeys are off. The package is loaded with the first passkey, so an app without them never loads it. `akan build`
leaves it out of the file the server renders pages with.

`usePasskey` from `akanjs/webkit` is the browser's half, for an app whose own server checks the answer.

API-compatible: `usePasskey`, its types and the error codes `passkeyHeldHere` and `passkeyFailed` are new, and
`setAccountIdByAdmin` and `setPhoneByAdmin` take an optional third argument, `toAnotherPerson`.
