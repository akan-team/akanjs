# pushLog Abstract
A record of each push the app addressed to one person, so the person can read back everything they were notified of.

## Rules
- `NotificationService.push()` writes one row per addressed person before its recipient gate, so a person who blocked
  pushes, paused them or has no device still finds them here; a caller whose own row already records the event
  (`activity`) passes `isRecorded: false`, or the inbox would list the same event twice. Somebody who left gets none.
- Rows are written only by that push (`cru: false`), each person reads only their own (`inSelf`, `readPushLog`
  refuses another's row with `pushLog.error.notRecipient`), administrators read none (`root` and `get` are `None`), and
  nothing reaches MCP.
- A chat message writes a row per recipient, so rows are hard-deleted after `PushLog.keepDays` (30) by the batch
  server's 04:50 KST job; soft removal would never shrink the table.
- The rows of a member who left are removed with them. Where `leave.purgeAfterDays` is over sooner than those 30 days, the
  user module's hourly job deletes them then, whether or not the member's own row can go yet.

## Workflow
- unread -> read: opening the row (`readPushLog`) or reading them all (`readAllPushLogOfSelf`).
