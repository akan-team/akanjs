---
"akanjs": patch
---

Sign-in, the admin console and the OAuth server of `libs/shared`. An app that keeps its own copy of the libraries takes
them with `akan update-library shared`.

Members:

- A dormant member can reset a password, by mailed code and by temporary password. They were told a mail was on its way
  and none was sent.
- The button in the password-reset mail opens the sign-in page: the app's host plus `oauth.signinPath`, `/signin` unless
  set. An app whose sign-in page is elsewhere sets that option. `EmailApi.sendPasswordResetMail` takes the address as a
  fifth argument. Without it the button opens the host given as the third, and a name in its place draws no button.
- The id fields ask a phone for the email keyboard and no capital first letter.
- `updateUser` refuses a nickname of spaces alone, as `setNicknameOfSelf` does.
- One restriction that cannot be lifted no longer keeps the later ones in place; it is logged and the rest go on.
- A sign-up that was opened and left empty is deleted a day after its last token ended, by an hourly job
  (`purgeEndedSignups`). One with anything entered stays, since an administrator may still activate it; its account id and
  phone number stay free for another sign-up, as before. The job goes by a new secret field, `user.signupEndsAt`, so a
  `prepare` row an operator or your own code made is never deleted, and neither is a draft opened before this version. If
  your app stores what a person enters at sign-up only in a model of its own, override `purgeEndedSignups` in your user
  service: the user row looks empty then.
- Active-user counts (`hau`, `dau`, `wau`, `mau`) leave out sign-ups nobody finished, so they drop on the first count.

Console:

- Two administrators can no longer hold one account id (`admin.error.accountIdAlreadyExists`). Rows that already share
  one stay as they are; remove the spare one.
- An administrator without a role can sign out.
- Signing in to the console by password keeps the member who is signed in beside it, as SSO did.
- `changePassword` answers a console session with no member as not allowed, instead of a framework error.

OAuth and SSO:

- `/oauth/token` answers 503 `temporarily_unavailable` when the database or cache cannot be reached, and the client's
  code or refresh token works on the next try. It answered `invalid_grant`, which makes a client drop its tokens.
- An app registered over OAuth stays registered for 90 days after its last token, not after its registration.
- A provider sign-in that fails leaves one `warn` with the provider, the address asked, the HTTP status and the
  provider's own words, never a code, token or secret.

`mermaid` moves to 11.17.2, and the README of `libs/shared` lists `resetRootAdmin`, `remote`, `offShelfEndpoints` and
`oauth.allowAdminSubject`.
