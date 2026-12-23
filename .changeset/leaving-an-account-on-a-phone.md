---
"akanjs": patch
---

In `libs/shared`, small faults around signing in and leaving:

- Deleting the account works also when the page never loaded the member, as on a phone that restored its session in the
  background; the button did nothing there. The answered survey keeps its date.
- A password and a code texted to a phone are cleared from the page's store once they were used.
- The app on a phone no longer counts as a new device each time it signs in from another network.
- `safeRedirectPath` refuses a path with a backslash anywhere, not only at its start.
