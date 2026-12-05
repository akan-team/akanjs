---
"akanjs": minor
"@akanjs/native": minor
---

feat(native): an iOS app's minimum is iOS 18.4

`akan build-ios`, `start-ios` and `release-ios` built apps that installed on iOS 16.0 and later, and akanjs's page code
does not run there: the fetch client used an iterator helper (`map.entries().map`), which WebKit has from 18.4, so
below it every query and mutation threw before it was sent and an app drew its sign-in screen and nothing past it.
The minimum is now 18.4 (`MinimumOSVersion`, the Swift target and the asset catalog), so the App Store stops offering
the app where it cannot work. Every device that runs iOS 17 can run 18.4; iPhone 8, 8 Plus and X, which end at iOS 16,
are no longer served.

Upgrade: rebuild the app. A store build made after this is offered to iOS 18.4 and later only. A page opened in a
browser is not covered by this floor: Safari before 18.4 still fails the same way.
