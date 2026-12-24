---
"akanjs": patch
---

In `libs/shared`, the sign-up steps that tell a caller something about other accounts, or hash a password, take a limited
number of calls a minute from one address: `setAccountIdInPrepareUser`, `setPasswordInPrepareUser` and
`setPasswordInPrepareUserWithSignToken` 60, `setNicknameOfPrepareUser` 120. `userExistsHasAccountId` allowed 20, but one
open sign-up could ask the same through `setAccountIdInPrepareUser` without end. An app raises them with
`option.setRateLimit({ endpoints })`.
