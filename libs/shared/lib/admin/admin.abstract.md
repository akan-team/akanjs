# admin Abstract
Owns administrator accounts, their roles and session tokens: the line between an operator and everybody else.

## Rules
- A password is hashed before it is stored; the original is never kept.
- `setAdminPassword` refuses a password shorter than `AdminObject.password`'s `minlength` (8) with
  `admin.error.passwordTooShort`. The root password from the env passes this check at boot (a short one is only warned of).
- Boot makes the root administrator, with `admin` and `superAdmin`, only when there is none. An existing root's password and
  roles go back to the configured ones only with the option `resetRootAdmin: true`; otherwise what the console changed stays.
- A password sign-in answers an unknown account and a wrong password with the same `admin.error.invalidCredentials`, and pays
  for one bcrypt check for the unknown one too. Misses are counted per account and address in `adminCache` and lock like a
  user's sign-in (`tooManySigninAttempts`).
- When the app's SSO policy refuses with `canPasswordSignin`, a password sign-in ends in `admin.error.passwordSigninClosed`
  before the credentials are looked at. An app that sets none takes passwords as before.
- An administrator whom the same policy leaves no password and whom `canSignin(accountId, "google")` does not let in either
  loses every refresh session at the next refresh, which ends in `shared.error.revokedRefreshToken` (not a reuse). So a
  session opened before the policy changed does not live on for as long as it is used. An app that does not set
  `canPasswordSignin` is unaffected.
- SSO needs `canSignin(accountId, ssoType)` for an existing administrator and `canSignup(accountId, ssoType)` for a new one, and
  without a policy it lets nobody in. Naver and Facebook, which do not vouch for a verified email, are refused for
  administrators whatever the policy says.
- No two live administrators share an accountId. Creating and editing in the console and making the first administrator refuse
  a taken one with `admin.error.accountIdAlreadyExists`, and of two that arrive at once one is refused too (the id is held in
  the cache for three seconds). A held id without a row means a save that failed or an administrator just removed, so the
  save waits until it is free instead of being refused. Rows that shared one before this rule stay, and an edit that leaves
  the id alone still saves.
- A password sign-in carries the `self` of a member already signed in beside the console, as SSO does. `signoutAdmin` is
  `Public` like `signoutUser` and answers by the token's `me`, or past the token's hour by the admin refresh token, so an
  administrator without a role can sign out too.
- Signing out in the console signs the member beside it out as well, and the other way round (`UserService.signoutBoth`).
  An admin session that ends by itself (expired, revoked) leaves the member signed in.
- Changing one's own password asks for the current one. The endpoints for credentials, roles and SQL keep agents out with
  `Person`.
- Changing a password, removing an administrator and taking a role away revoke the refresh sessions, and access tokens from
  those sessions are refused too.
- Nobody grants or takes a role above their own. `setAdminRoles` replaces the whole list at once, checks the same policy for
  every role it adds or drops, and changes nothing when one is refused. The save and the role policy's `onChange` (once per
  role) are one transaction, and sessions are revoked after the commit when a role was dropped.
- viewer, manager, admin and superAdmin are all staff. Staff may read user data (`Staff`, `SelfOrStaff`); editing or removing
  somebody else's user record (`SelfOrAdmin`) and credentials, sanctions and roles (`Admin`) take admin or above.
- A platform administrator (`PlatformAdmin`) is an `Admin` whose id is in the env's `AKAN_PLATFORM_ADMIN_IDS`, separated by
  commas. The list changes by the env only, and an empty one names nobody. `isPlatformAdmin` answers only whether the signed-in
  administrator is on it.
- The `me` a user's token carries along is read again with its current roles at every user refresh, and a removed
  administrator drops out. An administrator's refresh reads the `self` it carries again too, and drops one that is gone or may
  not sign in.
- An administrator's access token lives an hour. A refresh token used again within ten seconds gets a sibling rotation
  (`browserRefreshGraceMs`), since the renewal before a render and the tab's own may meet, and one that names the same
  `attemptId` gets it later too. Any other reuse ends every session of the administrator.
- Two changes to one administrator's roles run one after the other, so neither writes over what the other gave or took.
- When only the administrator's session ended, `refreshAdminJwt` takes just the administrator's identity and refresh cookie from
  a caller that holds its session in cookies. A live `self` in the token is signed again by itself with its own expiry
  (`dropAdminIdentity`); without one, the session cookie goes too.
- The mention slice (`inMention`) declares its `Staff` guard itself, since a named slice does not inherit the root guard. A
  mention source answers "every label of this model", so it must never open to anybody but staff.
- A mention chip shows only the local part of the `accountId` (`hello@x.com` → `hello`), so no text holds an administrator's
  whole address.

## Workflow
- Check whether anybody exists, then make the first administrator only.
- A sign-in opens a refresh session and puts the administrator's identity into the access token.
