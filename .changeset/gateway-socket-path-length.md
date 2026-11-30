---
"akanjs": patch
"@akanjs/cli": patch
---

fix(server): a gateway serves from a long runtime folder on Windows, and refuses one it cannot serve

Windows holds a unix socket path to 107 bytes. A replica's socket was `<runtime folder>/akan-child-<pid>-<time>-<n>.sock`,
so past a runtime folder of about 74 characters no replica could listen, at some pids and not others, and nothing
said why. `akan-control.sock` hit the same limit at 89, which left `akan logs` with nothing to attach to.

- A replica's socket is now `akan-child-<8 hex>-<nn>.sock`, 27 characters at any pid.
- A socket whose path in the runtime folder is too long binds in `<temp>/akan-<hash of the runtime folder>/` instead.
  Each runtime folder has its own, every run reuses it, and the gateway sweeps leftovers there as it does in the
  runtime folder. `akan logs`, `akan console` and `akan preview` look for the control socket where the server put it.
- A socket path still too long there stops the gateway before it starts a replica, with an error
  (`unixSocketPathTooLong`) naming the path, its length and the limit. The control socket logs the same as a warning.

macOS and Linux bind longer paths, so a socket there stays in its runtime folder at any length; only the replica
socket's name changes.
