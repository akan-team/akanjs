---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

API-compatible: `akanjs/client/native/contact-picker` is new, `Contact` gains the optional `emails` and
`GetContactsOptions` the optional `projection.emails`.

An app can let the user choose a person without asking for the address book. Name `contact-picker` in `native.plugins`
and call `contactPicker.pickContacts({ fields: ["name", "phones"], multiple: true })`: it opens the system's picker on
iOS and Android and in Chrome on Android, asks for no permission, and answers with the people the user picked.
`contactPicker.addContact()` opens a filled-in form on phones and a vCard file on desktops and in browsers. An app gets
the plugin only by naming it, so nothing changes for the others.

`contacts.getContacts({ projection: { emails: true } })` now reads email addresses too. Without it, the answer is what
it was.

On iOS the picker brings an `NSContactsUsageDescription`, although iOS 26.5 never showed it. It is the neutral text
"Use your contacts.", which the `contacts` plugin now has too. A text your app sets still wins.

If your app takes the `contacts` permission only to invite someone or to share or pay, move it to the picker: from
January 27, 2027 Google Play lets an app that targets Android 17 or later keep `READ_CONTACTS` only where the picker is
not enough (https://support.google.com/googleplay/android-developer/answer/16935362). The new page **Native → Contacts**
shows both.
