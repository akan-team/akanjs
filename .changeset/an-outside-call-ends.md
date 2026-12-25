---
"akanjs": patch
---

In `libs/util` and `libs/shared`, a call to an outside service ends when the service does not answer, and what it refused
or cut short is told.

**Text messages** (`PurpleApi`)

- A provider that says nothing is waited for 20 seconds; there was no limit. The caller gets `util.error.textUnanswered`:
  the text may or may not be on its way, and nothing sends it again. A refusal is `util.error.textNotSent`, with the
  provider's own words in the server log.
- After `textUnanswered` the code can still be entered. `startPhoneSign` answers as for a text that went, so the page goes
  on to the code and a new number keeps its sign-up; the code asked for again there says that nobody answered.
  `st.do.setPhoneInPrepareUser` shows the error and goes on to its `redirect`. Both stayed on the page of the number.
- The `solapi` package is no longer used: it sent a text up to three times more when the connection broke. Remove it from
  your `package.json` unless your own code imports it.
- A text goes out at once. It was booked for the server's own time, so on a clock five minutes ahead it came five minutes
  late. `send(to, text, at)` still books one for `at`.

**Mail** (`EmailApi`)

- A silent server is waited for 20 seconds, not ten minutes.
- `deliverMail(mail)` is new and answers `{ isSent, isUnanswered, accepted, refused }`. `sendMail` still answers `true` when
  one recipient was taken; the refused ones are now a `warn`. No log line at `info` or above holds a recipient's address.
- The sign-up code and the temporary password also come as plain text, which spam filters ask for.
- `mailer` takes `port`, `secure` (TLS from the start, `true` on port 465) and `requireTLS`. Set `requireTLS: false` only
  for a mail catcher on your machine: login and mail then travel unencrypted. Until now a `port` was ignored and 587 used.
- When nobody confirmed the mail with a temporary password, that password works for its 30 minutes, since the mail may
  still arrive.

**Object storage** (`ObjectStorageApi`)

- `saveData` writes the file as it arrives: 300 MB took 630 MB of memory and takes 19 MB. The local file is replaced only
  once all of it is there.
- `copyData` copies inside the store, up to 5 GB. The copy keeps its content type and the access of its source, on every
  S3-compatible service; it was always public on AWS and always private elsewhere. The key needs `s3:GetObjectAcl` to
  read that access, and without it the copy is private. A copy from a public path to a `private/` one works now, and one
  the other way is refused with `util.error.privateCopyToPublic`.
- `makePublic` and `makePrivate` change the access alone and keep the type. On R2 and MinIO, which open files by bucket,
  they answer `false`; they said `true` and changed nothing.
- An address is escaped, so a key with `#`, `?`, `%` or `+` has one that opens it. An address saved before is still taken by
  `deleteData`. The keys `libs/shared` makes hold none of these characters.
- `invalidateObjects` works: CloudFront refused every call. It uses the region and keys of the storage, not `AWS_*`.
- A call the store does not answer ends after 20 seconds with `util.error.storageUnanswered`, a download once it is quiet
  that long. A large upload gets longer, so one on a line of 64 KB a second still goes through.

**Alerts, pushes, sign-in, commands**

- A Discord alert over 2,000 characters is cut instead of lost, an embed at Discord's own limits. When Discord asks to
  wait, the alert waits up to ten seconds in all and is sent then.
- A push title, subtitle and sender name are cut at 100 letters, and the body on Android and the web to what is left of
  4 KB. A `tag` in Korean, or longer than 64 letters, works on iPhones.
- iPhone pushes go again as soon as a wrong server clock is put right. They were refused for up to 50 minutes more.
- Facebook sign-in calls Graph API v26.0; v18.0 ended on January 26, 2026. Meta has named no end for v26.0 yet, and its rule
  of two years after the next version makes that November 2028 at the earliest. GitHub is called with
  `X-GitHub-Api-Version: 2022-11-28`, supported until March 10, 2028. `SsoProvider.apiVersions` and
  `GithubApp.apiVersion` hold both days for a check of yours.
- `GithubApp.refreshAccessToken(refreshToken)` is new. GitHub voids the old pair with each refresh, so store the new one.
- `executeCommand` no longer breaks Korean letters in long output.

**If your workspace holds copies of the libraries**, each line can be taken over by itself. The error keys go into
`libs/util/lib/_util/util.dictionary.ts`.

- Texts: `libs/util/srvkit/purpleApi.ts`, keys `textNotSent` and `textUnanswered`; `startPhoneSign` in
  `libs/shared/lib/_sign/sign.service.ts` and `setPhoneInPrepareUser` in `libs/shared/lib/user/user.store.ts`.
- Mail: `libs/util/srvkit/emailApi.ts`. For the temporary password also `libs/shared/srvkit/signChallenge.ts`,
  `libs/shared/lib/_sign/sign.service.ts` and `emailCodeMailFailed` in `libs/shared/lib/user/user.dictionary.ts`.
- Storage: `objectStorageApi.ts`, `storageApi.ts`, `blobStorageApi.ts` and the new `s3Signer.ts` in
  `libs/util/srvkit/storageApi/`, keys `storageUnanswered`, `storageRequestFailed` and `privateCopyToPublic`.
- Discord: `libs/util/srvkit/discordApi.ts`.
- Pushes: `libs/util/srvkit/apnsClient.ts` and `pushNotificationServer.ts`.
- API versions: `libs/shared/srvkit/ssoProvider.ts` and `libs/util/srvkit/githubApp.ts`.
- Commands: `libs/shared/srvkit/executeCommand.ts`.
