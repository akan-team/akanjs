---
"akanjs": patch
---

In `libs/shared`, these sign-up steps take a limited number of calls a minute from one address:
`setAccountIdInPrepareUser`, `setPasswordInPrepareUser` and `setPasswordInPrepareUserWithSignToken` 60,
`setNicknameOfPrepareUser` 120. An app raises them with `option.setRateLimit({ endpoints })`.
