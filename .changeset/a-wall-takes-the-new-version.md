---
"akanjs": patch
---

**A wall or a kiosk takes a new version by itself: `rootLayout().notices({ unattended: true })`.** A page that nobody touches kept the version it was opened with through any number of deploys. With this choice, which is off by default, the page reloads once its websocket has come back to a server of another build.

- It first asks for its own address three times, a minute apart, after a random part of a minute, and reloads only where each answer is of that other build. A rollout that is still changing servers, a build that does not start or a page that would end at a sign-in leaves it as it is.
- It stays while somebody uses it: touched within five minutes, typed text or a changed form, an open dialog, a button or an assistant still at work, an upload on its way, a playing film without `loop`, a full screen that a button began.
- Touches inside an `<iframe>` are not noticed. A page drawn in the browser cannot tell beforehand that it would end at a sign-in.
- It does nothing under `akan start` and in an installed app, whose pages come by its own updates.

API-compatible: the notices take one more optional setting.
