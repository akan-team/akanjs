# user Abstract
Owns a user's sign-up, authentication and status. Reviewing profile pictures (`appliedImages`) is left to the app.

## Rules
- No two active, dormant or restricted accounts share an accountId or a phone.
- A phone number is one number however it is typed. Storage, send limits and departure records use the `spellPhone`
  spelling (010-1234-5678, or +country for a foreign one), and a lookup also finds a row stored as typed before this rule
  (`phoneSpellingsOf`). A text nobody can dial is refused.
- An address is one mailbox however its capitals were typed. A new accountId is stored trimmed and in lower case
  (`spellAccountId`), the part before the `@` too: the mail standard lets a host tell capitals apart there, and none in wide
  use does. Only A to Z are folded. Sign-in, reset, SSO, the lock after misses and the check that an id is free also find a
  row stored as typed before this rule (`accountIdHolders`), and so does the console's `byMailbox`; the generated `byAccountId`
  finders compare exactly. An administrator who only respells an id leaves the proofs earned under it.
- Two accounts made in two spellings before that both keep signing in, each by its own; any other spelling reaches the
  lower-case one. Which of them stays is the app's decision, for which `mailboxReport` lists them. A reset is mailed to the
  address as the account holds it, never as the caller typed it.
- One accountId and one phone belong to one live account. An activation (an administrator's too) and a change on an active
  account look the value up again while holding it by `CacheLock`, and the later one is refused with `accountIdAlreadyExists`
  or `phoneAlreadyExists`.
- A `+tag` or a dot makes a different accountId. `foldedAccountId` is the accountId without them (`foldAccountId`: lowercase,
  no `+tag`, for Gmail no dots). Every write of the accountId writes it too. A row from before this field has none until its
  owner comes back in an app that turned `signup.oneAccountPerMailbox` on. No sign-in reads it.
- With `signup.oneAccountPerMailbox` on, an email sign-up whose address folds to a live account's under another spelling is
  refused with `accountIdInOtherSpelling`, where the address is typed and again at the activation. An SSO sign-up, an
  administrator's change of accountId and an administrator's activation are not refused. Off by default.
- A prepare user's id alone allows nothing. Every sign-up step and the activation come with the signup token bound to that
  draft (`typ: "signup"`, 24 hours), and `generatePrepareUser` resumes only a live draft by its token. An administrator's
  activation (`activateUserByAdmin`) skips the sign-up policy and issues no session.
- Each time a signup token is issued, its end is noted on the draft (`signupEndsAt`, `updatedAt` stays as it is), and the
  activation clears it. An hourly cron (`purgeEndedSignups`) deletes a draft whose end is a day past, row and all, only when
  nothing was ever entered in it, and takes it off the `prepareUser` counter; no hook and no cascade runs. A draft that holds
  anything stays, since it may wait for an administrator to activate it, and its accountId and phone keep nobody else from
  signing up. A prepare row an administrator or the app made itself has no such date, nor has a draft from before this field,
  so neither is deleted.
- An answer that issues a signup token sets the same token as an HttpOnly cookie, and the server reads that cookie when the
  argument is empty. An SSR page uses the cookie alone; CSR and native pass the argument. The activation expires the cookie.
- A step names the draft's accountId or phone only to have it compared. Left out, as by a page that was reloaded and forgot
  the step before, the draft's own is used.
- An activation needs at least one verify of the policy. By default a draft whose accountId is an email address needs one that
  proves an email (`Verify.provesEmail`); a draft whose accountId is no address (a wallet or phone sign-up, GitHub's
  `github:<id>`) needs any verify but password. `signup.requireVerifiedEmail: false` or
  `activateVerifies: [...Verify.provesIdentity]` takes anything but password. Only `signup.activateVerifies: []` lets
  somebody in unproven. An accountId a person types is an email address and never shaped like an SSO row's
  `<provider>:<id>` (`:`). Policies agreed on the activation screen (`activateUserWithAgreePolicies`) are written with the
  activation, so a refused one leaves no agreement behind.
- An app decides who signs up, and which SSO its members use, in one `setMemberPolicy({ canSignup, canSso })` in
  `lib/option.ts`. `canSignup` is asked before a draft takes an address, number or SSO account (so before a code is sent)
  and again at the activation. It is not asked when an existing account signs in, nor when an administrator activates
  (`activateUserByAdmin`). `canSso` covers sign-up and sign-in alike; an administrator's sign-in follows `setAdminSsoPolicy`.
- Verified emails come from two places: the accountId, when it is an address and the account holds an email, google, kakao,
  naver, apple or facebook verify (`Verify.provesEmail`), and the addresses proven by a code after sign-up
  (`verifiedEmails`, lowercase). `listVerifiedEmails` answers both. A password alone proves no address.
- An active account proves an address by `requestEmailCodeInActiveUser` → `verifyEmailInActiveUser` (`Person`). Its code slot
  is apart from the ones of sign-up and password reset (one per account and purpose, holding the address, 10 minutes, one
  use), so a code of one is worth nothing in the other, and a public reset request cannot wipe a code in use. Wrong codes (5
  per code, 50 a day) are counted per purpose too, so misses on the public reset do not block this path, nor the other way
  round. The limit of 5 mails an hour per mailbox (`foldAccountId`) is shared with sign-up; the reset has one of its own;
  requests are limited to 5 an hour per account. An address equal to the accountId adds the `email` verify, as sign-up does; any other one, or the one an accountId
  just moved off, goes to `verifiedEmails`. A write that did not stick is refused with `emailVerifyNotSaved`. The accountId
  never changes here, and `verifiedEmails` stay when it changes elsewhere.
- A person sees the addresses invitations trust (the proven accountId and `verifiedEmails`) through `verifiedEmailsOfSelf`
  and drops one of `verifiedEmails` through `removeVerifiedEmailOfSelf` (`Person`); accountId and `verifies` stay as they are.
  The address equal to the current accountId is the sign-in address and cannot be dropped, proven or not
  (`signinEmailNotRemovable`). An invitation mailed to a dropped address leaves the list and can no longer be accepted; one
  already linked to the account (by id) is untouched.
- This path reads no other account. It shares the mail limit with sign-up, so the limit's answer (`tooManyEmailCodes`) can tell
  that somebody was signing up with the address within the hour. A reset is counted before the account is looked for, and an
  address without one gets a code that is sent to nobody, so neither the limit, nor the count of wrong codes, nor the answer to
  a wrong sign token tells whether an account exists.
- The mail server and the text message service get 20 seconds. After that nobody knows whether the message went out, so it
  is not sent again and the code stays valid. A sign-up code is answered with `user.error.emailCodeMailFailed` by mail and
  `util.error.textUnanswered` by text message (`textNotSent` when the service refused it).
- A password-reset code answers the same when it fails, so it does not tell whether an account exists. So does the reset by
  a temporary password (`resetPassword`) for an unknown account and for a second request within three minutes. A temporary
  password the mail server did not confirm can be used for 30 minutes too, beside the one of an earlier mail, and using
  either ends both. Then the next request does not have to wait three minutes.
- An SSO, email or password verify counts only for the accountId it was earned under. When a prepare user's accountId
  changes, typed or by another provider's SSO, only phone and wallet stay; the same accountId given again keeps them all.
- When an active user's accountId changes (an administrator's `setAccountIdByAdmin`), every verify that proves an email
  (`Verify.isEmailProof`) is dropped; phone, wallet, password and github stay. An SSO whose provider changed its id
  (`renameSsoAccountId`) keeps that provider's verify and drops the other email proofs. A new address becomes a verified
  email only once it is proven itself.
- Every way to sign in (password, phone, SSO, refresh) passes one gate. A restricted account is kept out until the restriction
  ends, or without an `until` until an administrator lifts it; one that ended is lifted at the sign-in and by a cron every ten minutes, where an account that could not be released
  is logged and the next one goes on. A dormant one may sign in and reset its password. A reset asked for a restricted one is
  answered like an unknown account's. A restriction and a role taken away (`subUserRole`) end the account's sessions.
- A change of status (sign-up, activation, restriction and release, dormancy and return, removal) moves the summary counters
  only when the status really changed.
- One code, by phone or email, is alive per account and use, with 5 misses per code and 50 a day, and 10 texts a day per number.
  A check without a live code is not counted, so nobody locks somebody out without having codes sent. A cache
  copy would give a six-digit code away behind a plain hash, so codes are cached only as an HMAC (over the use's slot, the
  number or address, and the code) keyed by HKDF from the server's JWT secret (`SignCode`). A value left by a build from
  before the HMAC answers as a wrong code but is not counted, and changing the JWT secret turns codes sent earlier into
  wrong ones. Sign tokens are stored as hashes and gone after one use, and one for signing in is no use for a password, nor
  the other way round. Signing in by phone never gives the userId away.
- A password sign-in locks after 10 misses in 15 minutes per account and caller address, and after 50 per account from
  anywhere. So misses from someone else's address leave the owner's open while they stay under the account's limit, and a
  locked account can still sign in by code, sign token or SSO. A reset proven by mail clears the count per account, not the one
  per address, and a temporary password works on an account locked by the former. An unknown account and one without a password also pay for one
  bcrypt comparison and get the error of a wrong password. An old password stored without a hash is hashed at the sign-in it
  matches, without the length rule and with the password verify added; sessions stay.
- The device that changed the password stays signed in; every other session and connected app (OAuth) ends. An app that opens
  several sessions on one device names them all by overriding `sessionIdsHereOf`. A reset without a session and an
  administrator's change end every session.
- `lastLoginAt` is when the person last opened a screen, not when a token was issued: refresh tokens rotate, so people seldom
  sign in again. `getSelf` writes it at most every ten minutes, without touching `updatedAt`, and so does any request of the
  person's own session (`SelfSeen`), but not one by an agent's token. The summary's daily count of users reads it.
- A nickname cannot be spaces alone: `setNicknameOfSelf` and the general edit (`updateUser`) both pass `User.assertNickname`.
- Changing a password (`changePassword`, `setPasswordWithSignToken`), and an administrator changing somebody's credentials or
  taking a token for them (`setPasswordByAdmin`, `setPhoneByAdmin`, `setAccountIdByAdmin`, `getAccessTokenByAdmin`), need
  `Person`: an agent's token cannot call them on any transport, and the MCP catalogue does not list them.
- An administrator's move to another address or number leaves the member signed in. With `toAnotherPerson`, the console's box,
  the account goes to someone else: every session, OAuth clients' too, and every push device ends in the transaction of the
  move, so a refused move signs nobody out. The password stays until the administrator sets a new one.
- The endpoints that sign in, sign up, send a code, check one or ask whether an account exists (20 a minute) carry a
  per-minute budget per address (`rateLimit`). It stands against floods, apart from the limits per number and account above;
  a signed-in user's sends and password changes are counted per account. An app adjusts it with
  `option.setRateLimit({ endpoints })`.
- A person may put only Files uploaded by their own session (`file.uploader`), or already on the row, into `image` and
  `images` (`OwnImages`, `user.error.imageNotUploadedBySelf`). An administrator may put any. A file from before uploaders
  were recorded stays only where a profile already shows it.
- A sign-in with Apple keeps Apple's latest refresh token in a secret field (`appleRefreshToken`), and once the account is
  removed, by its owner or an administrator, Apple is asked after the commit to revoke it: App Store review guideline 5.1.1(v)
  requires that. A refusal is logged as a warning and the token stays on the removed row. An account from before this field
  has one from its next Apple sign-in on.
- A sign-in that failed at an SSO provider leaves one `warn` in the server log: the provider, the address called, the HTTP status
  and the provider's `error` and `error_description`. Codes, tokens and the client secret are cut out even where the provider
  sends them back. The page gets a dictionary key only.
- The limit on signing up again counts from the departure. Once a removal is done, its time is kept per hash of accountId and
  phone (a sign-up cannot read a removed row) and compared with `resignupDays`. A plain hash of a phone falls to trying every
  number, so it is kept as an HMAC keyed by `signup.leaveHashKey`, or by the JWT secret without one; a plain hash from before
  the key is still found. An accountId is folded to one name per mailbox (`foldAccountId`), so another `+tag` does not get
  around it. A record is deleted after `signup.leaveRecordDays`, a year by default.
- `signup.codeLimits` changes the limits on codes (misses a day per account, mails an hour per mailbox, texts a day per
  number). Misses a day per caller address are counted only when an app sets that limit: one office's or carrier's address is
  shared by many people. So are the sign-up codes sent to one mail domain in an hour (`hourlyDomainSignups`); a reset is not
  counted there.
- The leave survey comes with the removal (`leaveSelf`, `Person`) and is written onto the removed row once it is done. When
  another lib's pre-remove hook refuses the removal, neither the survey nor a departure is kept. Writing the survey is best
  effort: a failure is logged and the departure still answers as done. `leaveAndSignoutSelf` takes the device's push token off
  before the removal (no write reaches a removed row) and answers with the session cookies cleared. What another lib must
  finish first (`useLeavePreparer`) runs once ahead of the removal, outside its transaction, so both endpoints get ten
  minutes. Both go through `leave`, so an app that overrides it is asked on every way out.
- A removed user's row and pictures stay, unless the app sets `leave.purgeAfterDays`. Then an hourly cron (`purgeDepartures`)
  empties the row of whoever is removed, by themselves or by an administrator, before the option was set or after: the
  nickname, every secret field, an app's own too, and the pictures in `image` and `images`; the rows of the passkeys are
  deleted, through the internal, since `PasskeyService` depends on this one. The survey, the restriction, the agreed policies
  and an Apple token Apple did not revoke (it is asked once more) stay until the row is purged, which happens the given number
  of days after the removal, and so is what `pushLog` still holds of the pushes to them. The keyed departure record stays for
  `signup.leaveRecordDays`.
- Only a picture the member uploaded (`file.uploader`) is deleted, and only while no other record names it in a `File` field:
  a banner or a notification made with it keeps it. A removed record does not count, and an id or address kept as plain text
  is not seen. What an administrator set, the server fetched, or was uploaded before uploaders were recorded stays too. The
  log names each picture that stays, and nothing deletes it later.
- Each step of that cron may be run again. A row whose picture the storage did not delete is not marked (`emptiedAt`), so the
  next run goes on with it, and it is not purged before: it is the only trace of the picture. One run takes 1,000 rows, the
  least recently tried first, so rows it can never finish hold back no other.
- A sign-in step that failed (`SignStep`) is told by the `SignProblemNote` that stands for it, and in a toast on a screen
  that has none.
- A draft that takes a provider's identity (`setSsoInPrepareUser`) loses the password written on it before, whether its
  accountId changes or not, so whoever opened the draft holds no password to the account.
- One JWT may carry `self` and `me` together, and each identity follows its own session id (`selfSid`/`meSid`). An access token
  of a revoked session is refused for the 7 days the refusal is kept (`RevokedSessions.deniedSeconds`, longer than a token's
  hour), and a refresh carries the other identity along only while that one is still valid. A user's sign-in does not carry an
  administrator's `me` when its revocation cannot be checked.
- Signing out (`signoutUser`, `signoutAdmin`, `leaveAndSignoutSelf`) ends both identities a browser or an app holds: both
  sessions are revoked, and both refresh cookies expire with the access cookie. Were one refresh cookie left, the next page
  load would renew it. A browser hands both over in its cookies; an app sends both refresh tokens in the body.
- A refresh token rotates. A browser refreshes one at a time, across its tabs too, and the server takes a reuse within 10
  seconds as a sibling's rotation. Any other reuse ends every browser session of the account. Only a caller whose processes
  share one token (the cloud CLI) asks with `{ graceMs, reuseRevokes: "lineage" }` to end that lineage alone. A refresh token
  issued to an OAuth client is refused here as an unknown one, and rotates and ends nothing.
- A browser's access token lives one hour. The page refreshes two minutes before the end, and looks again every minute and
  whenever the tab shows, the window takes focus or the network returns. A page load or RSC navigation that arrives expired is
  renewed by the server from the request's refresh cookies before the render (`SessionRenewal`, `option.setSessionRefresh`).
  `self` and `me` each come back on their own refresh cookie only; the expired access token vouches for neither. An app's own
  `setSessionRefresh` wins.
- A page counts a token's life by the server's clock, not the device's (`SessionClock`). Each refresh answer measures how far
  the device is off, from the token's `iat` and the time the refresh was asked for, and keeps it in client storage; a token
  that does not fit it is refreshed once and measured again. A clock fast by less than half a life is taken as it reads (the
  token is only renewed early). An answered refresh is not asked for again within a minute.
- A caller that keeps its tokens itself (a native shell, a CSR app on another origin, a server's or test's `fetch`) gets a
  7-day token, but only when it asks for body tokens (`x-akan-session-tokens: body`, or an allowed other origin), holds no
  session cookie and is no page on the server's own host (its `Origin` is the server's host, or `Sec-Fetch-Site: same-origin`).
  `AccountMiddleware` decides per request, and the user and admin services sign with `WebSession.accessTokenExpiresAt()`.
- A browser's user and admin refreshes go out one after the other, across tabs too: sent together after an expiry, each would
  come back with its own identity alone. A call with an expired Bearer token of the app itself is read by its session cookie.
  A malformed token, one with another signature, app or environment, and a revoked one never fall back to the cookie.
- `session.cookieOnly` is on by default: a sign-in, an SSO completion and a refresh give a server-rendered page HttpOnly
  cookies alone, with an empty body `jwt` and no `refreshToken`. Body tokens go only to a caller without a session cookie that
  asks for them with `x-akan-session-tokens: body` or comes from an allowed other origin, and that answer sets no session
  cookie (`WebSession`). `false` gives every caller both.
- A CSR client (a native shell) is on another origin than the API, so it neither receives nor sends the HttpOnly refresh
  cookie. It keeps the refresh token of the sign-in's or refresh's body in the OS credential store (`secretStorage`), one per
  user and admin scope, and sends it in the refresh body. A reinstalled app empties that store at its first start, so it does
  not inherit the sign-in of the installation before.
- Outside local, session and refresh cookies are named `__Host-` (`__Host-jwt:<appName>`,
  `__Host-userRefreshToken:<appName>`), so no sibling subdomain or parent domain can plant a copy. The earlier names are not
  read, and signing in or out clears them.
- Web SSO binds its state to the browser by an HttpOnly `__Host-ssoState` cookie (`ssoState` in local). The server takes the
  origin of the provider's `redirect_uri` from the request, not from a cookie, and refuses a host the app did not declare.
  `X-Forwarded-Host` and `-Proto` count only from a trusted hop (the gateway, or a proxy `AKAN_TRUSTED_PROXIES` names), so a
  proxy that ends TLS has to be one. A session or refresh cookie that arrives twice reads as none. GitHub is identified by its
  unchanging numeric id (`github:<id>`), Apple by the `sub` checked against its JWKS (`apple:<sub>`), and an email provider's
  address is taken only when verified. A destination is a path of the same site.
- An old GitHub row stored by login moves onto the numeric id only when it holds an address GitHub verified for that account
  (`verifiedEmails`, or an accountId that is an email). Otherwise it stays, a new sign-up begins, and the warning in the log
  names the user id alone. Native SSO moves it at the hand-off.

## Workflow
- Create a prepare user (issuing the signup token) → verify and fill in the profile → activate. The `_sign` service runs the
  steps for codes, passwords and SSO.
- A sign-in issues an access token and a refresh session. The server sets the session cookies HttpOnly (`SessionCookie`), and a
  page reads the expiry from an unsigned claims cookie. `getAccessTokenByAdmin` returns its token in the body only and touches
  no cookie.
- An administrator can change roles, restrictions, account details and the profile's status.
- A sign-in session records its kind of device (`kind`), user agent, network (an IPv4 /24 or IPv6 /48, never the full address)
  and last refresh. A session from before these records has none and shows as an unknown device; while one is alive, no sign-in
  counts as a new device. The first session after a sign-up and an administrator's sign-in as the user (`signinAs`) raise no
  new-device signal (`newDeviceSignin`). The session list and the remote sign-out leave the sessions of apps connected by
  OAuth alone. A session from before the records takes the device of the request that refreshes it, so such rows fade out.
- A push token keeps the session id of the request that registered it (`sessionId`). Signing one session out remotely drops its
  tokens; signing out every other device keeps the current session's tokens and the current device's (`pushDeviceId`) old
  tokens without a session.
- A refresh removes the previous entry from the owner's list as it rotates. A revocation marks the lineage id and then walks the
  list again, and a refresh checks that mark after adding its entry, so one running at the same moment does not outlive a
  sign-out. The mark also refuses an earlier token that has left the list.

prepare -> active -> dormant -> active, active|dormant -> restricted -> active
