---
"akanjs": patch
---

In `libs/shared`, a password typed into a sign-up draft no longer survives when a provider sign-in takes the draft over.
Someone could open a draft, type a password, have another person finish it with Google or GitHub in the same browser, and
then sign in to that person's account with the password. The draft now loses the password together with the proof that it
had one.
