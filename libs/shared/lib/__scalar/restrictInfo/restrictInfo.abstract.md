# restrictInfo Abstract
Holds until when a user is restricted, and why.

## Rules
- A restriction has a reason. Without an `until` it never ends by itself: only an administrator lifts it
  (`RestrictInfo.isOver`).
- The user service sets and clears it as it restricts and releases.
