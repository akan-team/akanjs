---
"akanjs": patch
"@akanjs/devkit": patch
---

What a person met on a first day with the framework.

- The default 404 and error pages are in the page's language, English or Korean, and in the app's own colors. They were
  English, dark and red in every app. A locale akanjs has no words in gets the app's default language, else English. A
  `.notFound()` of your own is drawn as before.
- An empty optional text area, e-mail or password field is not drawn as valid before anybody wrote in it.
- A new app's background covers a page shorter than the window. An app that kept the sample's `page/styles.css` adds
  `display: flow-root; min-height: 100dvh;` to the `body` rule that holds the two gradients.

`libs/shared`, which an app copies and merges by hand:

- The member's and the administrator's sign-in are a real form with `username` and `current-password`, so a password
  manager fills them. Enter sends them and the password reset.
- A sign-up that is reloaded on the password step, or on the code step of a phone, goes on. `setPasswordInPrepareUser`
  and `verifyPhoneInPrepareUser` take `null` for the address and the number, and use the ones the draft holds.
- A sign-up refused at its last step for an unproven address or phone says so. A local start warns when a sign-up by
  email cannot be finished, because neither `mailer` nor `MASTER_EMAILCODE` is set.
- The modules' abstracts are in English, also those of `libs/util`.

Files to take over: in `lib/_sign`, `Sign.Zone.tsx`, `Sign.Util.tsx` and `sign.service.ts`; in `lib/user`,
`User.Template.tsx`, `user.dictionary.ts`, `user.signal.ts` and `user.store.ts`; `lib/admin/Admin.Util.tsx`; and every
`*.abstract.md`. `sign.service.ts`, `user.signal.ts` and `user.store.ts` go together.
