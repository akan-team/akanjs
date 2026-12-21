---
"akanjs": patch
---

The signal-test sandbox now lets a test reach this machine through an address of one of its own network interfaces, as it already did for localhost. A test that calls its own server as an outside peer (through the machine's LAN address, to check how forwarded headers from an untrusted hop are handled) was refused before.
