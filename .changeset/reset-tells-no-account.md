---
"akanjs": patch
---

In `libs/shared`, a password reset no longer tells a stranger which addresses have an account, and a stranger can no
longer lock a member out of it.

- Asking for a reset, checking its code and setting the password answer the same for an address without an account: the
  hourly mail limit, a mail that could not be sent and a missing account each used to answer differently.
  The answer no longer waits for the mail server either, whose time told the two apart.
- A wrong code counts only while a code is live. Ten guesses at the public reset check used to refuse every code of that
  account for a day, without a single mail sent. A code now takes 5 guesses, and an account 50 wrong ones a day.
- The five code mails an hour are counted per mailbox, so `name+1@` and `name+2@`, or a Gmail address with other dots, do
  not get five each. Resets have a count of their own.
- An account locked by wrong passwords from many addresses opens again for its owner through the mailbox: a mailed
  password still signs in, and a completed reset clears the lock.
- A mailed password sent twice at the same moment is accepted once.

API-breaking: `SignCode.maxCodeFails` is `maxCodeTries` (per code) and `maxDailyCodeMisses` (per account and day), and
`registerEmailCode` no longer counts the mail: call `countEmailSend(address)` before it where an app sends codes itself.
