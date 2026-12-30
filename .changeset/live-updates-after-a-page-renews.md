---
"akanjs": patch
---

fix: live updates come back with the next page after the session ended in an open tab

Where only the server renews a session, through `option.setSessionRefresh`, a tab left open past the token's end went on
as a visitor. The next page was drawn for the person again, but the tab's WebSocket was not told: every room behind a
guard stayed refused, so lists and notifications stood still until the page was loaded anew or the connection dropped.
A tab that was handed its token at sign-in also went on sending the ended one with every call.

Now the tab takes over the renewed session as soon as the server has answered for a page or a `router.refresh()`.
