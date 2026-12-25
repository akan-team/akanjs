# shared Abstract
Holds the shared library's root service for batch and the store actions that sign in and out.

## Rules
- The service itself is an empty root that runs in the batch server mode.
- A client sign-in sets the administrator's and the member's auth, then redirects.
- A sign-out clears the user token and resets the local administrator and member state before it moves: to `redirect` when it is
  given one, and otherwise it renders the current page again.
