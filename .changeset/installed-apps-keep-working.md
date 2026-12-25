---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"@akanjs/language": patch
---

A change that breaks the apps already installed on phones and desktops is noticed, and an installed app says which
build it is. An app from a store keeps calling the endpoints of its own build after the server moved on.

- `akan verify` warns, for an app that declares `native`, of every endpoint and named slice the branch removes, renames
  or changes so that an older build can no longer call it: another kind, address or type, a new required argument, a
  path part more or less. An endpoint moved to another model's module has another address too, unless its `prefix`
  option keeps the old one. So have all of them after a change of `api.prefix` or `api.websocketPrefix`, and an app's own
  module that does not spread a library's takes the library's endpoints away. The warning is `akan.endpoint.old-build`.
  An endpoint marked `@deprecated` in an earlier change may go without one.
- Every call of an app built from now on names its platform, version and build number, and nothing else: `ios-1.4.2+57`.
  The request line of `AKAN_LOG_CANONICAL=1` ends with it as `appBuild=…`, so the log shows which builds still call an
  endpoint. Only the app's own server is told, and a browser sends nothing.
- `.with(CallerApp, { nullable: true })` hands that build to an endpoint, which can then tell an old app to update.
- A page delivered over the air names the version and build number of its release, not those of the installed shell.

API-compatible: `CallerApp`, `AppBuild` and `SignalContext.getAppBuild()` are new.
