---
"akanjs": patch
---

In `libs/shared`, an email address is one account however its capitals are typed. `Kang@example.com` at sign-up and
`kang@example.com` at sign-in used to answer "wrong id or password", a reset was said to be sent and never came, and a
second sign-up, or Google's lower-case answer, opened a second account for the same mailbox.

- A new account id is stored trimmed and in lower case. An older one stays as it is stored, and sign-in, reset, SSO and
  the check that an id is free find it by any spelling, through one small index the next start builds.
- Where a mailbox has two accounts already, each still signs in by its own spelling. Any other spelling reaches the
  lower-case one. `mailboxReport()` in `@libs/shared/srvkit` is a migration that only plans: it lists such accounts by
  member id and writes nothing, since which one stays is the app's decision.
- Wrong passwords are counted per mailbox, not per spelling, and a reset is mailed to the address the account holds.
- An id that is no address, such as `github:1234`, and an administrator's account id are compared as before.

API-compatible: `spellAccountId` and `accountIdSpellingsOf` in `@libs/shared/common`, and `AccountIdHolders` and
`mailboxReport` in `@libs/shared/srvkit`, are new. The generated `findByAccountId` and its siblings still compare exactly.
