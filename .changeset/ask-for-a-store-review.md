---
"akanjs": patch
"@akanjs/native": patch
---

An app can ask for a review: `useStoreReview` from `akanjs/webkit`.

- `askForReview()` shows the App Store's own sheet on iOS, once per app version and at most every 122 days. Name the new plugin in `akan.config.ts`: `native: { plugins: ["store-review"] }`. In a browser and on the other platforms it does nothing.
- `openStorePage()` opens the page for writing a review in the App Store (`useStoreReview({ appStoreId })`), or the app's page in Google Play, for a "Rate us" button. It needs no plugin.
- Android's review sheet comes only with a library of Google Play, which akanjs does not bring. An app that adds it in a plugin of its own passes it as `useStoreReview({ ask })`.

API-compatible: `useStoreReview` with its two option types and `akanjs/client/native/store-review` are new, and nothing else changes.
