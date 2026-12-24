---
"akanjs": patch
---

In `libs/shared`, what is kept of a deleted account no longer gives its phone number away, and the limits around sign-in
codes are settings.

- The re-signup limit remembers a departed phone and address by hash. Trying every phone number reversed the plain one
  from a copied cache, so it is now keyed: by `signup.leaveHashKey`, or by a key drawn from the JWT secret. Departures
  recorded before are still found.
- `signup.leaveRecordDays` says how long a departure is remembered. It stays a year unless set, and `0` keeps none.
- A departed mailbox is held back under each of its addresses. `name+2@` came in at once where `name@` had to wait.
- `signup.codeLimits` changes how often a code may be missed and sent, with today's numbers as the default.
  `dailyCallerMisses` is new and off: it stops one address that tries a few codes on each of many accounts.

API-compatible: `SignCode.configure`, `SignCode.limits` and `SignChallenge.configureLeaveRecord` are new, and the code
checks of `SignCode` and the sign service take the caller's address as an optional last argument.
