---
"akanjs": patch
---

In `libs/shared`, deleting an account that signed in with Apple also ends the sign-in at Apple, which App Store review
asks of an app with accounts (guideline 5.1.1(v)). The server keeps the refresh token of the latest Sign in with Apple in
a secret field and revokes it once the account is removed. An account made before gets one at its next Apple sign-in.

`security.sso.apple` takes the signing key's text as `privateKey`, for a deployment that hands out secrets and no files.

API-compatible: `User` gains the secret `appleRefreshToken`, `keyFilePath` is optional, and `SsoProvider.revokeApple` is new.
