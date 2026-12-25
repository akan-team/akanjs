# @libs/shared

Accounts, sign-in, files and the shared admin console for every app in this workspace, plus the rich-text editor.
Built on `@libs/util`; every app mounts it.

## Entry points

| Import | What it holds |
|---|---|
| `@libs/shared/server` | server barrel: `option`, services, signals, documents |
| `@libs/shared/client` | client barrel: `cnst`, `fetch`, `st`, module components (`User`, `Admin`, `File`, …) |
| `@libs/shared/srvkit` | guards (`Every`, `User`, `Staff`, `Admin`, `SuperAdmin`, `SelfOrAdmin`, `SelfOrStaff`, `SignupHolder`, `Person`, `SSOGoogle` and the other `SSO*`), internal args (`Self`, `Me`, `Account`, `AgentCall`, `SignupUserId`), caller helpers (`accountOf`, `isAdmin`, `isStaff`, `activeUserId`, `isAgentCall`), refresh sessions, `SignupToken`, `SsoFlow`, `AccountMiddleware`, `mailboxReport` (a migration that lists the mailboxes two accounts share) |
| `@libs/shared/webkit` | browser helpers: `refreshSession`, signup-token storage, `useAutoSubmit`, `useYjsRelay` (its transport's `subscribe(id, onFrame, events)` passes `events` to the room's pubsub handle, so an editor whose socket dropped catches up), `addFileUntilActive` |
| `@libs/shared/common` | isomorphic helpers: `RichText` (editor document codec), `RichUrl`, `MentionGrammar`, `withRedirectQuery`, `safeRedirectPath`, `idOf`, `pkcePair`, `getQueryMeta`, `spellPhone`, `spellAccountId`, `isDialable` |
| `@libs/shared/ui` | `Field`, `Editor`, `Markdown`, `Administrator`, `Auth`, `Only`, `StatTile`, `UserLeave` |

## Modules

Each module's invariants are in its abstract next to the code.

- `user`: sign-up (signup token), password, phone and SSO sign-in, profile review, restriction, re-signup limit — [abstract](lib/user/user.abstract.md)
- `passkey`: signing in with a fingerprint, a face or the screen lock, off until `security.passkey` is set — [abstract](lib/passkey/passkey.abstract.md)
- `admin`: operator accounts, roles and sessions — [abstract](lib/admin/admin.abstract.md)
- `_oauth`: the OAuth 2.1 server in front of `/mcp` — [abstract](lib/_oauth/oauth.abstract.md)
- `file`, `privFile`: public and private uploads — [file](lib/file/file.abstract.md), [privFile](lib/privFile/privFile.abstract.md)
- `notification`, `banner`, `setting`, `summary`: push and in-app notices, banners, app settings, user counters
- `_shared`: the lib's root service and the store actions that run admin and user sign-in and sign-out together — [abstract](lib/_shared/shared.abstract.md)

## Options (`env.server.*` → `ModulesOptions`)

| Key | Meaning |
|---|---|
| `rootAdminInfo` | the root admin's account id and password, created at boot when missing; unset creates none, so nobody can sign in to create the first admin |
| `resetRootAdmin` | `true` puts the root admin's configured password and its `admin` and `superAdmin` roles back at every boot; unset, boot leaves an existing root admin as the console last set it. Turn it on for one boot to get back in |
| `signup.activateVerifies` | verifies a prepare user must hold one of before activation, and `[]` admits every sign-up; unset follows `signup.requireVerifiedEmail` |
| `signup.requireVerifiedEmail` | unset or `true` asks a sign-up by email address for a proven address (`email` or an email-based SSO), `false` for any verify but `password` |
| `signup.codeLimits` | how often a sign-in code may be missed and sent: `dailyMisses` for one account (50), `hourlyMails` to one mailbox (5), `dailyTexts` to one phone (10), and `dailyCallerMisses` from one address, whichever accounts it tries. The last is not counted unless set, because people behind one office or carrier address share it. `hourlyDomainSignups` (`{ max, sharedDomains }`, not counted unless set) bounds the sign-up codes sent to the addresses of one mail domain; name in `sharedDomains` those that hold everybody's mailboxes. `SignCode.setLimits` sets the same from the app's `lib/option.ts` |
| `signup.leaveRecordDays` | how long a deleted account's phone and address are remembered, for the re-signup limit (`setting.resignupDays`) to be told by; unset a year, `0` remembers none |
| `signup.leaveHashKey` | the key of the hash they are remembered under; unset, one drawn from the JWT secret, whose change then lets the departed back in early |
| `leave.purgeAfterDays` | days after which a removed member's row is deleted, and what `pushLog` still holds of the pushes to them. Setting it also empties, within the hour, the row's secret fields (your own too) and nickname, and deletes their passkeys and the profile pictures they uploaded, for members who left earlier as well; none of it can be undone. A picture another record names in a `File` field stays, and the log names it; one your app points at by an `ID` field, or by its address in a text, is deleted. Unset, the row and the pictures stay |
| `signup.oneAccountPerMailbox` | `true` refuses an email sign-up under another spelling of a live account's mailbox (`foldAccountId`: a `+tag`, the dots of a Gmail address); unset tells them apart. Capital letters never do |
| `signup.memberSso` | the SSO providers a member may sign in or up with; unset admits every configured one, `[]` leaves SSO to administrators |
| `nativeSso.callbackSchemes` | deep-link schemes a native app may take an SSO code back on; unset admits the app's own name |
| `nativeSso.primaryHostFor` | the providers whose native sign-in comes back to the app's first hostname, for one that admits a single callback address; unset, none |
| `session.cookieOnly` | unset or `true` answers a server-rendered page's sign-in, SSO completion and refresh with HttpOnly cookies alone (`jwt: ""`, no `refreshToken` in the body); a native or client-rendered app on another origin still gets body tokens. `false` hands every caller its tokens in the body too. Either way a browser's access token lives one hour and a caller that keeps its tokens itself and holds no session cookie keeps seven days |
| `upload.keepPhotoPlace` | `true` stores an uploaded picture with the place it was taken; unset, `addFiles` blanks it (EXIF and XMP), because anyone who has a file's address may open it. A video keeps what it carries, and so does everything in `privFile` |
| `oauth` | `enabled`, `issuer`, `resource`, `consentPath`, `signinPath`, `clients`, `dynamicRegistration`, `allowedRedirectSchemes`, `accessTokenSeconds`, `clientIdMetadata`. `signinPath` (`/signin` unless set) is also where the password-reset mail's button leads |
| `oauth.extraResourcePaths`, `oauth.resolveIssuer`, `oauth.consentSpansTeams` | for a server that hosts more than one MCP endpoint or name: further paths a token may be granted for, the origin a request is answered under (`null` for the configured one), and a line on the consent page that the connection acts in every team the person belongs to |
| `oauth.allowAdminSubject` | `true` lets a session that holds only the admin console identity connect an MCP client, which then acts as that admin; unset, only a member may. Turning it off ends such grants at their next refresh |
| `offShelfEndpoints` | the endpoint names an OAuth client's token is refused at over HTTP, beside every `mcp: false` one. Repeat the list of `option.setMcp({ excludeEndpoints })` here: that one hides them from `/mcp` alone, and the same client could still call them directly |
| `remote` | sign-in to other servers' MCP endpoints on a member's behalf (the `_remote` module), off until `enabled: true`, because it makes this server call an address a member names. Also `callbackPath`, `clientName`, `allowPrivate` (private and loopback addresses, unset only in a local run), `allowUrl` (a function that narrows the addresses) and `callTimeoutMs` (how long one tool call may take, two minutes unless set) |
| `security.sso` | SSO provider credentials (`google`, `github`, `kakao`, `naver`, `facebook`, `apple`), declared in `@libs/util` |
| `security.passkey` | `rpId`, the one domain passkeys are made for, without `https://` or a port (`example.com` serves its subdomains too, `localhost` on your own machine), and `name`, what a device shows beside them. Unset, passkeys are off. Changing `rpId` orphans every passkey made |

Who may sign up, and with which providers, is a function rather than an option: `setMemberPolicy({ canSignup, canSso })`
from `@libs/shared/srvkit`, called once in the app's `lib/option.ts`. `canSignup` hears the address, phone or SSO account
before a code is sent for it and again as the draft becomes an account; an operator's activation passes it.

The JWT secret, storage, mail, SMS and push are `@libs/util` options.
