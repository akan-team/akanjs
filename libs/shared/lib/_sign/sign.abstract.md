# sign Service Abstract

Runs the steps of signing up and in: account id and password, codes by phone and email, sign tokens, password reset, SSO.
The user module owns an account's status and storage; the rules for codes, tokens and locks are in `user.abstract.md`.

## Rules

- A combined endpoint (`generatePrepareUserWithAccountId`, `startPhoneSign`, `signinWithPhoneCode`) passes the same checks as
  the steps it joins: a taken accountId or phone, the limit on signing up again, the texts per number, the code itself, a sign
  token used once. Each of those steps was `[Public]` or bound to the signup token this call makes, so it is `[Public]`, with
  the tightest of their `rateLimit`s.
- A draft and its accountId or phone are made in one transaction, so a value already taken leaves no draft. The code is sent
  after the commit, so a mail or text that failed reaches the caller.
- The answer of `startPhoneSign` decides the next page and carries the signup token of a new number. So a failure that leaves
  open whether the text went out (`util.error.textUnanswered`) is answered as if it had, and a code that comes late can still
  be entered. Sending again on that page tells the same failure.
- `startPhoneSign` sends a known number a sign-in code only and answers null, which does not tell whose account it is. A new
  number goes onto the draft the signup token resumes, or onto a new one.
- A number of `MASTER_PHONES` takes `MASTER_PHONECODE` without a text in a local run or a testing environment only. Anywhere
  else it is texted a fresh code like any other, and a value that is set there leaves one warning at boot.
- One number, `STORE_REVIEW_PHONE`, takes `STORE_REVIEW_PHONECODE` without a text in every environment, for a store's review;
  both have to be set. It signs in, and signs up while no account holds the number; changing a phone or resetting a password
  never takes it. It must be a number no SIM holds. The limits on texts and wrong codes stay, and boot says that it is on.
- The addresses of `STORE_REVIEW_EMAILS` (comma separated) take `STORE_REVIEW_EMAILCODE` without a mail in the same way, for a
  sign-up by email only: a password reset and an added address are always mailed a fresh code. They must be mailboxes we hold.
- A native app's SSO comes back to the host the app called. The providers named in `nativeSso.primaryHostFor` come back to the
  app's first hostname instead, whose callback address must be registered with each of them. A web SSO always comes back to the
  host it was asked on, since its state cookie is bound to that host.
- A local start warns when the policy asks for a proven email and neither `mailer` nor `MASTER_EMAILCODE` is set: a sign-up by
  email would be refused at its last step.
- SignService is only ever the one that injects user, setting and admin services. A user service injecting it would close a
  circle, so the user signal calls the sign-up and sign-in steps through `srv.user.with(srv.sign)`.
