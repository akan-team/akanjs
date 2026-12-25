---
"akanjs": patch
---

A server that stops under load on a busy machine no longer cuts requests as its port closes. After the notice it stopped
answering for a moment and closed the port once three turns of its event loop had brought no request, a tenth of a
millisecond: a caller that had just been answered and was connecting again needed longer than that, and lost its request
to a reset connection. On one core shared with three to six busy processes, 8 to 32 of 100 stops cut some. The port now closes
once nobody has asked for about 25 ms, and a request that arrives until then waits that long for its answer. Callers that
never pause are held for a tenth of a second at most, unless the machine is busy. A proxy that does not check
`/_akan/app/ready` can still lose a call that connects at that very instant.
