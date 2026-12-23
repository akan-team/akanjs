---
"akanjs": patch
---

Replacing a server behind a proxy that checks `/_akan/app/ready` no longer fails the requests that arrive while it
stops. A proxy that does not check, or that runs on the same machine, can still lose a few. On `SIGTERM` it goes on
answering for up to 3 seconds, or until nobody has asked for a second: `/_akan/app/ready` says 503, and each answer
closes its connection, so the proxy sends the next request to another server. Then the port closes, at an instant when
no request that has arrived is left unread. `AKAN_STOP_NOTICE_MS` sets the time and `0` turns it off; it never takes more
than half of what a stop has for answers. `akan start` and Ctrl-C stop as fast as before.

A signal that reaches every process of a server at once, as systemd sends by default, no longer ends the replicas while
the gateway still takes requests: they stop when the gateway asks them to. Set `KillMode=mixed` all the same, or the
page renderer is ended with the pages under way.

API-compatible: `AkanIpcMessage` gains `leaving`, which a child that does not know it ignores.
