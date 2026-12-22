---
"@akanjs/cli": minor
"@akanjs/devkit": minor
---

`akan create-service <name> <app> --endpoint false` writes only the service and its abstract, for a service no client calls; the dictionary, signal and store stay unwritten, and a signal can be added later for internal jobs. The `akan-service` skill names the option and how a signal reaches a second service with `srv.a.with(srv.b)`. No upgrade step is needed.
