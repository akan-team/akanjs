---
"akanjs": minor
"@akanjs/cli": minor
---

feat(native): a native build calls the server its target names, and says which

A cloud build of a native or desktop app called `<app>-<env>.<serveDomain>` unless `AKAN_PUBLIC_SERVER_URL` was set
in the shell, whatever server the app's `routes` declared, and nothing showed which address a build had taken. Now a
build for `debug`, `develop` or `main` calls, in this order:

- `AKAN_PUBLIC_SERVER_URL` when the web build inlined one, from the shell or `--public-env`;
- the target's new `serverUrl` for that env, an http(s) origin: `native: { serverUrl: { main: "https://api.example.com" } }`;
- the first domain `routes` give the target's `basePath` for that env (a wildcard domain is skipped);
- `<app>-<env>.<serveDomain>` as before, now with a warning that names the three ways to choose.

Every build and release prints the address it chose and where it came from, and `bundle.json` records it as
`web.serverUrl`. `pack-update` hands the update the same address, and `pack-update --against` refuses an update that
would call another server than the store build it is for. `build-ios`, `build-android` and `build-desktop` take
`--public-env` as the release commands do.

Upgrade: no code change. An app whose `routes` give a target's basePath a domain for an env now calls that domain
instead of `<app>-<env>.<serveDomain>`; a store build already out there keeps its address, and an update packed
`--against` it is refused until `serverUrl` or `AKAN_PUBLIC_SERVER_URL` names that address again. Code that reads
`AkanAppConfig.routePageLibs` reads `routes` instead.
