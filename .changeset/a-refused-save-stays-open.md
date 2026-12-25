---
"akanjs": patch
---

`libs/shared`, what stayed as if done when the server refused it. An app that keeps its own copy of the libraries merges
these by hand.

- `User.Util.SetAccountIdByAdmin`, `SetPasswordByAdmin` and `SetPhoneByAdmin`: a refused save leaves the field open with
  what was typed, so it can be corrected or tried again. The id and the phone field stayed locked until the page was
  left, and the password field closed. Enter saves in all three and waits for the answer, cancel goes back to what was
  saved last, and an account without an id or a phone starts from an empty field instead of the word "empty".
- The toast that says why a save was refused takes the place of the one that says it is being saved.
- A phone code that could not be sent no longer holds back the next press for 20 seconds, starts no countdown and opens
  no code field (`requestPhoneCodeForSetPassword`, `requestPhoneCodeForSignin`, `setPhoneInPrepareUser`,
  `startPhoneSign`).
- `st.do.recountSummary` ends its loading state when the recount fails.
