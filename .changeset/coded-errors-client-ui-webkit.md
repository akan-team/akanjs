---
"akanjs": minor
---

Failures in `akanjs/client`, `akanjs/ui` and `akanjs/webkit` now carry a code, as those in server, service, signal,
constant, document, fetch, store, common and base already did. New classes: `ClientRouteError` (`invalidRouteModule`,
`invalidPageConfig`, `invalidRouteChain`, `invalidPageApp`, `invalidPagePrompt`), `ClientRuntimeError`
(`runtimeNotRegistered`, `routerNotInitialized`, `deviceNotLoaded`, `clientOnly`, `offsiteRefused`,
`dictionaryNotFound`, `dictionaryLate`, `nonErrorRefusal`), `WebkitError` and `UiError`. `AkanRedirectError`,
`AkanNotFoundError`, `NavigationRefused`, `RouteArgError` and `RouteArgPending` now extend `AkanError` with the codes
`redirect`, `notFound`, `navigationRefused`, `routeArgInvalid` and `routeArgPending`; `AkanNotFoundError` carries status
404 and `AkanRedirectError` its redirect status. A tool failure an MCP app view cannot restore now throws a `WebkitError`
coded `toolFailed` with status 500 where it threw a plain `Error` without one. Messages are unchanged, so a check on the message still matches; branch
on `error.code` or `<Class>.is(error)` instead. `akanjs/test` stays outside the rule: its helpers fail a test run with a
plain `Error`. The `errorCodes` guideline lists every new code.
