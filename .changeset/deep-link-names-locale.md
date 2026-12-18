---
"akanjs": patch
---

A deep link whose path starts with a locale, such as `myapp://ko/cloud`, opens in that locale. A running app used to push it under its current locale (`/en/ko/cloud`, a 404), and a cold start dropped the locale. Like `router.setLang`, the move waits until that locale's texts are in. The language `router.setLang` kept stays as it was.
