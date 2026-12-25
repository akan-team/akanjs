---
"akanjs": patch
"@akanjs/devkit": patch
---

What a person had typed is still there after their session ended by itself. The next form that opened cleared every form
draft as soon as nobody was signed in, which is just when a save is refused. The drafts now wait for the same person,
whichever session they come back with, at most the seven days they always had. Another person signing in clears them,
and so does signing out.

API-compatible: `resetAuth({ sessionEnded: true })` and `setServerOrigin(origin, { jwt: null, sessionEnded: true })` drop
a session without clearing the drafts; without it both count as signing out, as does `setAuth` with no token.
