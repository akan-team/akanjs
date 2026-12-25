---
"akanjs": patch
---

`libs/shared` and `libs/util` take over what apps built on them have added.

In `libs/shared`:

- The editor takes files and Notion pages by drag and paste, shows a bar for formats and one for tables and callouts, and
  counts the uploads under way. An agent can propose an edit, which the person accepts or refuses. An edit made for a
  block that was changed since is refused, and its words stay to read.
- A press on a mention with the command or control key opens a new tab in read-only content.
- Sign-in says what went wrong beside the button that was pressed, instead of in a toast that is gone. `SignStep`,
  `SignProblemNote` and `SignButton` do the same in screens of your own. A screen without the note goes on saying it in a
  toast.
- `pushLog` keeps a row for each push a person was sent, for 30 days, so somebody who muted pushes can read them. A push
  passes `isRecorded: false` to leave none.
- A device whose pushes were turned off stays off until they are turned on again, and one that signs in later is
  registered then.
- The device a password is changed on stays signed in. Every other session and connected app ends.
- Signing out works after the access token ran out. It ends the device's pushes and the sessions of both the member and the
  administrator signed in there.
- A restriction without an end lasts until an administrator lifts it.
- Two role changes to one account at the same moment both hold.
- A provider's button shows that it is at work until the next page is there, and signing out leads to a sign-in page that does
  not send the person back to the page they left.
- New options: `signup.oneAccountPerMailbox`, `signup.memberSso`, `signup.codeLimits.hourlyDomainSignups`,
  `nativeSso.primaryHostFor`, `oauth.extraResourcePaths`, `oauth.resolveIssuer` and `oauth.consentSpansTeams`.
- `FileService.eraseUploadsOf`, `PrivFileService.eraseGroup` and `PrivFileService.erasePrivFile` delete files with their
  stored objects, and the last two the rows as well, so that none still says whose file it was. `readFileStream` reads
  one too large for memory. A private file keeps the purpose and group it was stored under, and
  `eraseGroup` goes by these. An older file without them is erased only where the group is a document id.

In `libs/util`:

- `mailer` takes Amazon SES beside SMTP, told apart by the shape of the option, and a look for the built-in mails.
- A push fits the 4 KB that Apple and Google take, and Android shows the sender's picture.
- Calendars (`calendarLanes`, `expandRecurrence`, `IcsCalendar`), color themes a person makes (`appearanceThemesOf`), a
  record of page faults (`FaultWatch`, `FaultIntake`), chimes, swipes, and hooks such as `useShareSheet` and `useNewWindow`.

What to change in an app that uses these names:

- The store action `verifyPhoneInPrepareUser` takes the phone: `(userId, phone, { redirect })`, or `null` for the draft's own.
- `PageSession` is `SessionRenewal`: `SessionRenewal.use("user", renew)` for each kind of account.
- `UserService.renewPageSession` is gone; `SessionRenewal` asks the service itself.
- The built-in mails are written by `AccountMail`, so `EmailApi.getHtmlContent` and `EmailApi.getVerificationCodeHtml` are
  gone.
- `EmailApiOptions` may hold keys of Amazon SES. Code that reads its `auth` or `address` takes `SmtpMailerOptions`.
- `RestrictInfo.until` may be empty. Ask `RestrictInfo.isOver` instead of comparing the date.
- `restrictUser` without an end lasts until it is lifted, where it lasted a year. Set none while a 4.0.0 server still runs:
  that server lifts it when the person signs in.
- `User.Util.VerifyPhoneInPrepareUser` takes the prop `phone`, and `refreshBeforeMs` comes from `@libs/shared/common`.
- `useYjsRelay().providerFactory` is `null` until the document is joined.
- `SsoMainButton` and `SsoSubButton` submit the form they stand in, so give each a form of its own.

An app that keeps its own copy of the libraries gets `user.foldedAccountId`, the model `pushLog`, the optional
`restrictInfo.until`, the optional `privFile.purpose` and `privFile.group`, and an index on who uploaded a file with
them. No stored row has to be rewritten.
