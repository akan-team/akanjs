---
"akanjs": major
"@akanjs/cli": minor
---

Signal tests run in a sandbox. Every secret-named value of the testing env and the process env (a key, token, password, a URL's password or secret query value) is swapped for a stand-in made for the run, a private key for a fresh key of its kind, and the test server reaches no host but its own: a `fetch`, `node:http`, `node:https`, `net` or `tls` connection to an outside host fails where it is made. Before, a signal test booted on the app's `env.server.testing.ts`, so a path that called a push, OAuth, LLM or other provider reached it with those keys. `stubOutbound(host, reply)` from `akanjs/test` answers an outside host's `fetch`, `outboundCalls()` lists what the server tried, and `configureSignalTest({ env })` values stay as written.

To upgrade: a signal test that relied on reaching a real provider stubs the host with `stubOutbound`, or runs by hand with `akan test <target> --live`, which boots on the real testing env with no sandbox, as before. A test that signs in with a value it also wrote into `env.server.testing.ts` gives that value with `configureSignalTest({ env })` instead, or the stand-in refuses it: a 3.x `libs/shared` signs its root admin in with the literal `admin1234`, so port 4.0's `libs/shared/lib/admin/admin.signal.spec.ts`, which makes its own `rootAdminInfo` (with `satisfies Partial<option.ModulesOptions>` where the lib's options have required fields).
