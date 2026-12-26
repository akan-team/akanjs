# @libs/util

Infrastructure adaptors, security primitives and generic UI that every other lib and app builds on.

## Entry points

| Import | What it holds |
|---|---|
| `@libs/util/server` | server barrel: `option`, the `security` and `localFile` services |
| `@libs/util/srvkit` | adaptors: `StorageApi` (`ObjectStorageApi`, `BlobStorageApi`), `FileManager`, `UntrustedFetch` (SSRF-safe downloads), `EmailApi`, `PurpleApi` (SMS), `PushNotificationServer`, `ApnsClient`, `DiscordApi`, `GithubApp`, `IpfsApi`; tokens and secrets (`jwtSign`, `jwtVerify`, `resolveJwt`, `resolveJwtSecret`, `createOpaqueToken`, `hashToken`); image helpers |
| `@libs/util/webkit` | browser hooks: `usePushNotification`, `useSpeech`, `useFileDrop` |
| `@libs/util/common` | pure helpers: `formatBytes`, `matchesAccept`, `randomString`, `shuffle`, `weightedPick`, `validate`, `shortenUnit`, `HandlerSet`, shell quoting; `untilAnswered`, a fetch policy for a read nobody is told about when it fails (`fetch.planOffer(untilAnswered)`) |
| `@libs/util/ui` | `Upload`, `CropImage`, `Signature`, `MapView`, `Chart`, `PdfViewer`, `QRCode`, `Print`, `CodeInput`, `TryButton`, … and the workspace recipes (`buttonRecipe`, `inputRecipe`, …) |
| `@libs/util/plugin` | `createFirebaseMessagingServiceWorker` |

The adaptors count and time each call to a provider through `outsideCall`: `sms`, `mail`, `discord`, `github`,
`storage`, `cloudfront`, `apns` and `fcm` are the `service` in the metrics and the trace. The sign-in of `@libs/shared`
goes by the provider's name.

The camera, contacts, location, push-notification and speech plugins in `plugin/*.plugin.ts` are registered by this lib's
`akan.config.ts`, so every app that mounts it inherits them.

## Modules

- `_security`: JWT signing for access tokens and typed, expiring tokens — [abstract](lib/_security/security.abstract.md)
- `_localFile`: serves blob storage over HTTP, sandboxed, 404 for anything missing or outside the root — [abstract](lib/_localFile/localFile.abstract.md)
- `_util`: the lib's root service and the notification-permission and map-view store — [abstract](lib/_util/util.abstract.md)
- scalars: `coordinate`, `accessToken`, `accessStat`

## Options (`env.server.*` → `ModulesOptions`)

| Key | Meaning |
|---|---|
| `security.jwtSecret` | access-token secret; required outside `local` |
| `security.sso` | SSO provider credentials, read by `@libs/shared` |
| `objectStorage`, `privateStorage` | public and private object storage |
| `mailer` | an SMTP server: `address`, `auth`, `from`, and `port` (587 unless set), `secure` (`true` on 465), `requireTLS` (`false` only for a mail catcher on your machine); or Amazon SES: `region`, `accessKeyId`, `secretAccessKey`, `from`. Either takes `fromName`, `logoPath` and `lang` for the code and password mails |
| `message`, `pushNoti`, `discord` | SMS, push (FCM/APNs) and Discord webhook settings |
| `githubAppInfo`, `ipfs` | GitHub App, IPFS gateway |
| `storePurchase` | in-app purchases `StorePurchaseApi` checks: `apple.bundleId`; `google.packageName` and `google.account`, the key file of a service account. `StoreNotificationApi` reads the stores' notifications with the same, and with `google.push`: the `audience` and `serviceAccount` of the Pub/Sub push subscription |
| `hostname` | public host name; unset, derived from the app and environment |
