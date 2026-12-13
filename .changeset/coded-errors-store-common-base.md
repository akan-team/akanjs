---
"akanjs": minor
---

Failures in `akanjs/store`, `akanjs/common` and `akanjs/base` now carry a code, as those in server, service, signal,
constant, document and fetch already did. New classes: `ConfigValueError` (`invalidUrl`, `missingPublicEnv`,
`invalidDatabaseMode`, `noDatabaseMode`, `databaseModeNotBuilt`, `databaseModeUnset`), `EnumLookupError` (`emptyEnum`,
`notInEnum`, `notInList`, `undefinedItem`), `ScalarError` (`scalarNotFound`, `missingValue`, `invalidValue`),
`CommonValueError` (`invalidJwt`, `invalidVersion`, `invalidLocaleConfig`, `roomKeyCycle`, `roomTooLong`),
`RouteConventionError` (`invalidPageSource`, `invalidRouteKey`, `routeOutsideSubRoutes`, `implicitLocaleSegment`,
`unsupportedReservedFile`, `routeConflict`, `unsupportedCatchAll`, `invalidDynamicSegment`), `RestRequestError`
(`requestFailed`), `EventStreamError` (`readerStalled`), `StoreDeclarationError` (`stateFactoryRequired`,
`invalidSilent`, `duplicateStateKey`, `notWritableState`, `notDerivedState`, `derivedKeyConflict`,
`invalidDerivedState`, `invalidComputedDeps`, `invalidStateType`, `notRegistered`), `StoreStateError`
(`invalidStateValue`, `fieldNotReady`, `derivedStateWrite`), `AgentToolError` (`unsupportedType`, `missingArgument`,
`invalidArgument`, `nullNotAllowed`, `unknownField`) and `AgentSurfaceError` (`unknownStateKey`, `stateKeyNotRead`,
`unmaskedState`, `imageUnviewable`, `imageTooLarge`, `navigationKept`, `noRoute`, `noSection`, `nothingNamed`,
`targetRequired`, `imageAbsent`, `resourceFailed`). Messages are unchanged, so a check on the message still matches;
branch on `error.code` or `<Class>.is(error)` instead. A `RestClient` request that the server refuses now throws a
`RestRequestError` carrying the response's status in place of the default 500, and `toError` wraps a non-`Error`
reason in an `AkanError` coded `nonErrorThrown`. The `errorCodes` guideline lists every new code.
