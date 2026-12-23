---
"akanjs": patch
---

In `libs/shared`, a sign-in begun in a phone or desktop app is finished only by the provider it began with. The answer of
another configured provider was accepted for it and treated as the first one's, so a person holding someone's address at
one provider could sign in to an account that only the other had vouched for. The browser sign-in was not affected.
