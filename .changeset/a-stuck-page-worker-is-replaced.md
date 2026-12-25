---
"akanjs": patch
---

A server in trouble gets out of it by itself in more cases, and its logs keep what happened.

- One page whose code never ends, such as a loop without an exit, no longer takes every page with it. The server asks
  its page worker for a sign of life; one that gives none for 60 seconds is replaced, and the log names the pages it was
  rendering. Those answer an error, also to everyone who waited for the same path, whatever the query. All other pages
  that waited are rendered by the next worker. A page that really computes that long needs a higher
  `AKAN_RSC_WORKER_HUNG_SECONDS`; `0` turns the check off. `akan start` never does it.
- A page asked for in the moment its page worker ends comes from the next worker. It answered 500 when it was asked for
  after the worker's channel had closed and before its exit was noticed.
- Several replicas in one container share the 55% of its memory at which a page worker is replaced. Each took all of it
  as its own measure, so with two the container ran out first. A worker is left 256 MB at least. One that is back at its
  share within an hour of being replaced needs more: it may then take half as much again as it uses, up to the 55%, and
  one warning in the log names the setting, `AKAN_RSC_WORKER_MAX_RSS_MB`, which still counts for each worker alone.
- `akan logs` shows every record again when the log holds Korean, Japanese, Chinese or emoji. Records went missing, and
  `akan logs --follow false` could wait for ever.
- The log files take about a million lines a second instead of 16,000. A folder that could not be made, or was removed, is
  made again for the next lines, where nothing was written until a restart. Lines that are lost are counted in one
  warning a minute.
- A replica whose gateway is too busy to take its log records drops the oldest and says how many. It kept them all in
  memory without a limit, and the warning could never appear.
- A machine's clock that is set back no longer keeps cached pages, blocked addresses, rate limits and held-back log lines
  for as long as the step.
- A cached picture under `public/` costs 0.2 ms of the server instead of 3 ms, since its source is not read and hashed
  for every answer. A source that changes is noticed as before.
- The docs name every variable an operator can set, under "Operator Variables" of the `akanjs/server` reference.

API-compatible: `MemoryLimit.resolveMaxRssBytes` takes an optional `sharers`.
