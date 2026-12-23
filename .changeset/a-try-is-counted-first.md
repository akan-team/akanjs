---
"akanjs": patch
---

In `libs/shared`, sign-in codes and passwords sent together get no more tries than ones sent one after another. The
limits (wrong codes, 10 wrong passwords per caller and 50 per account in 15 minutes) were read before a guess
was compared and counted after it, so guesses that arrived together all passed: a test of 1,000 at once had every one
compared. A try is now counted first.

- A phone or e-mail code sent twice at the same moment is accepted once.
- The limit of five code mails an hour also holds for requests that arrive together, and its hour starts at the first.

API-breaking: `SignChallenge.isSigninLocked` is `takeSigninTry(accountId, ip)`, which answers the try that
`failSignin` or `clearSigninFailures` takes; its `lock` is `"caller"`, `"account"` or `null`. Change it only where an app calls these itself.
