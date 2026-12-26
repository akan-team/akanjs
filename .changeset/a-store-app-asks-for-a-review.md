---
"akanjs": patch
---

`useStoreReview` asks for a review on Windows too, in the Microsoft Store's own sheet, when the app came from that store
and names the plugin `store-review`. An app from a folder, an installer or an `.msix` you signed yourself gets
`{ asked: false }` as before. `askForReview` answers once the sheet is closed, and a question that never reached the
store does not count.

`openStorePage` opens the Store app where a review is written, once you name the app's Store ID:
`useStoreReview({ microsoftStoreId: "9WZDNCRFHVJL" })`. Without the plugin the browser shows the app's page.

An app that names `store-review` for iOS needs no new build for the App Store: installed ones go on getting web updates.
A Mac app from the Mac App Store would ask as well, but Akan.js makes no app for that store yet.

API-compatible: a new option, `microsoftStoreId`.
