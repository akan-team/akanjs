---
"akanjs": patch
---

In `libs/shared`, a sign-in code or password is counted against its limit before it is compared. The limits stay as
they are, 10 wrong passwords per caller and 50 per account in 15 minutes.

- A phone or e-mail code is accepted once.
- The five code mails an hour are counted the same way, and the hour starts at the first.

API-breaking: `SignChallenge.isSigninLocked` is `takeSigninTry(accountId, ip)`, which answers the try that
`failSignin` or `clearSigninFailures` takes; its `lock` is `"caller"`, `"account"` or `null`. Change it only where an app calls these itself.
