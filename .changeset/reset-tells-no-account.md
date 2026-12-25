---
"akanjs": patch
---

In `libs/shared`, a password reset answers the same for every address, and its limits are counted anew.

- Asking for a reset, checking its code and setting the password answer alike with and without an account, and do not
  wait for the mail server.
- A code takes 5 wrong tries, and an account 50 a day. A wrong code counts only while a code is live.
- The five code mails an hour are counted per mailbox, and resets have a count of their own.
- A completed reset opens a locked account again, and a mailed password still signs in meanwhile.
- A mailed password is accepted once.

API-breaking: `SignCode.maxCodeFails` is `maxCodeTries` (per code) and `maxDailyCodeMisses` (per account and day), and
`registerEmailCode` no longer counts the mail: call `countEmailSend(address)` before it where an app sends codes itself.
