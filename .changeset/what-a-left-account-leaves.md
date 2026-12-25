---
"akanjs": patch
---

In `libs/shared`, what is kept of a deleted account is kept under a key, and the limits around sign-in codes are settings.

- The re-signup limit keeps a departed phone and address under a key: `signup.leaveHashKey`, or one drawn from the JWT
  secret. Departures recorded before are still found.
- `signup.leaveRecordDays` says how long a departure is remembered. It stays a year unless set, and `0` keeps none.
- A departed mailbox is held back under each of its addresses.
- `signup.codeLimits` changes how often a code may be missed and sent, with today's numbers as the default.
  `dailyCallerMisses` is new and off: it limits the misses of one address over all accounts.

API-compatible: `SignCode.setLimits`, `SignCode.limits` and `SignChallenge.configureLeaveRecord` are new, and the code
checks of `SignCode` and the sign service take the caller's address as an optional last argument.
