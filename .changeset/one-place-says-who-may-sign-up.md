---
"akanjs": patch
---

An app with `libs/shared` says in one place who may sign up: `setMemberPolicy({ canSignup, canSso })` in its
`lib/option.ts`. `canSignup` gets the address, phone or SSO account before a code is sent for it, and once more as the
sign-up completes, so no path goes around it. `canSso` keeps members off a provider the app configured for its operators
only, before they leave for that provider. Without the call everyone may sign up as before.

API-compatible: `setMemberPolicy` and `MemberPolicy` are new in `@libs/shared/srvkit`, and `user.error.signupNotAllowed`
and `user.error.memberSsoNotAllowed` in the dictionary.
