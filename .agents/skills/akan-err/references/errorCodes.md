<!-- akan:generated -->

# Akan.js error codes

Generated from the akanjs sources of this release: every code a framework error carries, so a caller branches on
`error.code`, or the `code` of the JSON it was answered with, rather than on the message.

- A **forwarded** error answers with its own JSON. Any other `AkanError` answers with its code and status, and in
  production with the status's reason in place of its message, which can name a table, a file or what a provider
  said (`akan start` and `AKAN_ERROR_DETAIL=1` keep the message).
- **Code on the wire** says whether that JSON carries `code`. A forwarded error whose JSON leaves it out is told
  apart by its `error` key and status.
- An app's own failure is a dictionary `Err`, which carries its key in `error` instead of one of these codes.
- In code, `AkanError.is(error, "<code>")` tests any framework error for a code, and `<Class>.is(error)` one class.

## Codes

| Code | Status | Error | Forwarded | Code on the wire | Source |
|---|---|---|---|---|---|
| `acceptBeforeLoad` | 500 | `CsrDevRuntimeError` | no | yes | `server/hmr/browser/csrDevRuntimeError.ts` |
| `alreadyApplied` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `alreadyInitialized` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `appNotStarted` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `artifactMissing` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `authRequired` | 401 | `McpAuthRequiredError` | no | yes | `server/mcp/McpDispatcher.ts` |
| `badGateway` | 502 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `badRequest` | 400 | `Exception.BadRequest` | yes | no | `signal/exception.ts` |
| `badRequest` | 400 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `baseMismatch` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `browserError` | 500 | `BrowserError` | no | yes | `signal/browserError.ts` |
| `browserScriptBuildFailed` | 500 | `BrowserScriptError` | no | yes | `server/hmr/browserScriptError.ts` |
| `buildFailed` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `builderUnavailable` | 503 | `AkanError` | no | yes | `base/akanError.ts` |
| `bytesThroughAny` | 500 | `SignalContractError` | no | yes | `signal/signalContractError.ts` |
| `circularDependency` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `clientComponentOnServer` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `clientOnly` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `compressorNotInitialized` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `conflict` | 409 | `Exception.Conflict` | yes | no | `signal/exception.ts` |
| `consoleDisabled` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `databaseLocked` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `databaseModeNotBuilt` | 500 | `ConfigValueError` | no | yes | `base/configValueError.ts` |
| `databaseModeUnset` | 500 | `ConfigValueError` | no | yes | `base/configValueError.ts` |
| `derivedKeyConflict` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `derivedStateWrite` | 500 | `StoreStateError` | no | yes | `store/storeStateError.ts` |
| `desktopAppRequired` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `deviceNotLoaded` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `dictionaryLate` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `dictionaryNotFound` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `directoryNotWritable` | 500 | `DirectoryNotWritableError` | no | yes | `service/predefinedAdaptor/directoryNotWritableError.ts` |
| `documentNotFound` | 404 | `NoDocumentError` | yes | no | `document/noDocumentError.ts` |
| `downloadUnsupported` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `duplicateRegistration` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `duplicateStateKey` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `emptyEnum` | 500 | `EnumLookupError` | no | yes | `base/enumLookupError.ts` |
| `entryMissing` | 500 | `CsrDevRuntimeError` | no | yes | `server/hmr/browser/csrDevRuntimeError.ts` |
| `envProfileUnbuilt` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `failed` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `fieldNotReady` | 500 | `StoreStateError` | no | yes | `store/storeStateError.ts` |
| `fileGrantRefused` | 403 | `AkanError` | no | yes | `base/akanError.ts` |
| `fileGrantUnavailable` | 503 | `AkanError` | no | yes | `base/akanError.ts` |
| `filterShadowsCrud` | 500 | `DocumentDeclarationError` | no | yes | `document/documentDeclarationError.ts` |
| `forbidden` | 403 | `Exception.Forbidden` | yes | no | `signal/exception.ts` |
| `gatewayTimeout` | 504 | `Exception` | yes | no | `signal/exception.ts` |
| `guardNotBuilt` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `handlerAlreadySet` | 500 | `DocumentDeclarationError` | no | yes | `document/documentDeclarationError.ts` |
| `handlerAlreadySet` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `helpersMissing` | 500 | `CsrDevRuntimeError` | no | yes | `server/hmr/browser/csrDevRuntimeError.ts` |
| `hostDeclined` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `hostFailed` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `hostTimeout` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `hostedAppNotFound` | 500 | `HostedAppError` | no | yes | `server/hosted/hostedAppError.ts` |
| `hostedAppStartFailed` | 500 | `HostedAppError` | no | yes | `server/hosted/hostedAppError.ts` |
| `hostedAppStopped` | 500 | `HostedAppError` | no | yes | `server/hosted/hostedAppError.ts` |
| `imageAbsent` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `imageTooLarge` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `imageUnviewable` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `implicitLocaleSegment` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `inlineFailed` | 502 | `PromptError` | no | yes | `signal/mcp/promptError.ts` |
| `insightTimeout` | 504 | `InsightQueryError` | yes | yes | `service/insightQueryError.ts` |
| `insightUnavailable` | 500 | `InsightQueryError` | no | yes | `service/insightQueryError.ts` |
| `internalError` | 500 | `Exception.Error` | yes | no | `signal/exception.ts` |
| `invalidAppModule` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `invalidArgType` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `invalidArgument` | 400 | `McpArgumentError` | no | yes | `server/mcp/McpExecutionContext.ts` |
| `invalidArgument` | 500 | `AgentToolError` | no | yes | `store/agentic/agentToolError.ts` |
| `invalidArtifact` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidCascade` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidCascade` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `invalidComputedDeps` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `invalidConfig` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidDatabaseMode` | 500 | `ConfigValueError` | no | yes | `base/configValueError.ts` |
| `invalidDerivedState` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `invalidDocument` | 500 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `invalidDynamicSegment` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `invalidErrors` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `invalidFileGrant` | 400 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidFilter` | 400 | `FilterQueryError` | no | yes | `document/filterMeta.ts` |
| `invalidIdentity` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidInject` | 500 | `InjectError` | no | yes | `service/injectError.ts` |
| `invalidInput` | 400 | `InvalidInputError` | no | yes | `constant/invalidInputError.ts` |
| `invalidInsightQuery` | 400 | `InsightQueryError` | yes | yes | `service/insightQueryError.ts` |
| `invalidJwt` | 500 | `CommonValueError` | no | yes | `common/commonValueError.ts` |
| `invalidKey` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidLocaleConfig` | 500 | `CommonValueError` | no | yes | `common/commonValueError.ts` |
| `invalidMessage` | 400 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidMetric` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidModelArgs` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `invalidModelType` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `invalidPageApp` | 500 | `ClientRouteError` | no | yes | `client/clientRouteError.ts` |
| `invalidPageConfig` | 500 | `ClientRouteError` | no | yes | `client/clientRouteError.ts` |
| `invalidPagePrompt` | 500 | `ClientRouteError` | no | yes | `client/clientRouteError.ts` |
| `invalidPageSource` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `invalidParam` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `invalidPath` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `invalidPrompt` | 500 | `PromptError` | no | yes | `signal/mcp/promptError.ts` |
| `invalidQuery` | 500 | `DocumentQueryError` | no | yes | `document/documentQueryError.ts` |
| `invalidQuery` | 500 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `invalidRoute` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidRouteChain` | 500 | `ClientRouteError` | no | yes | `client/clientRouteError.ts` |
| `invalidRouteKey` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `invalidRouteModule` | 500 | `ClientRouteError` | no | yes | `client/clientRouteError.ts` |
| `invalidRouteModule` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `invalidRscResponse` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidSchema` | 500 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `invalidSignal` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidSignalArg` | 500 | `UiError` | no | yes | `ui/uiError.ts` |
| `invalidSilent` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `invalidStateType` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `invalidStateValue` | 500 | `StoreStateError` | no | yes | `store/storeStateError.ts` |
| `invalidStorageKey` | 400 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidTextField` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `invalidToolCall` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `invalidUrl` | 500 | `ConfigValueError` | no | yes | `base/configValueError.ts` |
| `invalidValue` | 500 | `ConstantValueError` | no | yes | `constant/constantValueError.ts` |
| `invalidValue` | 500 | `ScalarError` | no | yes | `base/scalarError.ts` |
| `invalidVersion` | 500 | `CommonValueError` | no | yes | `common/commonValueError.ts` |
| `ipcRequired` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `irreversible` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `jobStalled` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `listFailed` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `liveAlreadySet` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `livePaused` | 409 | `AkanError` | no | yes | `base/akanError.ts` |
| `liveRoomLimit` | 429 | `LiveRoomLimitError` | yes | yes | `service/liveRoomLimitError.ts` |
| `liveRoomTaken` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `loaderBatchMismatch` | 500 | `DocumentQueryError` | no | yes | `document/documentQueryError.ts` |
| `locked` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `logControlUnavailable` | 503 | `LogControlUnavailableError` | no | yes | `server/logging/logTailClient.ts` |
| `mapWithoutOf` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `missingArgument` | 500 | `AgentToolError` | no | yes | `store/agentic/agentToolError.ts` |
| `missingFilterQuery` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `missingInput` | 400 | `InvalidInputError` | no | yes | `constant/invalidInputError.ts` |
| `missingModel` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `missingPublicEnv` | 500 | `ConfigValueError` | no | yes | `base/configValueError.ts` |
| `missingRenderItem` | 500 | `UiError` | no | yes | `ui/uiError.ts` |
| `missingSlice` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `missingValue` | 500 | `ConstantValueError` | no | yes | `constant/constantValueError.ts` |
| `missingValue` | 500 | `ScalarError` | no | yes | `base/scalarError.ts` |
| `moduleMissing` | 500 | `CsrDevRuntimeError` | no | yes | `server/hmr/browser/csrDevRuntimeError.ts` |
| `moduleNotMounted` | 404 | `AkanError` | no | yes | `base/akanError.ts` |
| `navigationKept` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `navigationRefused` | 500 | `NavigationRefused` | no | yes | `client/navigationGuards.ts` |
| `noAgentSession` | 500 | `UiError` | no | yes | `ui/uiError.ts` |
| `noDatabaseMode` | 500 | `ConfigValueError` | no | yes | `base/configValueError.ts` |
| `noHandler` | 500 | `SignalContractError` | no | yes | `signal/signalContractError.ts` |
| `noRootElement` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `noRootLayout` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `noRootRoute` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `noRoute` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `noSection` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `nonErrorRefusal` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `nonErrorThrown` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `notApplied` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `notDerivedState` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `notFound` | 404 | `AkanNotFoundError` | no | yes | `client/routeControl.ts` |
| `notFound` | 404 | `Exception.NotFound` | yes | no | `signal/exception.ts` |
| `notFound` | 404 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `notFound` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `notInEnum` | 500 | `EnumLookupError` | no | yes | `base/enumLookupError.ts` |
| `notInList` | 500 | `EnumLookupError` | no | yes | `base/enumLookupError.ts` |
| `notInitialized` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `notInitialized` | 500 | `InjectError` | no | yes | `service/injectError.ts` |
| `notRegistered` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `notRegistered` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `notRegistered` | 500 | `DocumentDeclarationError` | no | yes | `document/documentDeclarationError.ts` |
| `notRegistered` | 500 | `FetchClientError` | no | yes | `fetch/client/fetchClientError.ts` |
| `notRegistered` | 500 | `InjectError` | no | yes | `service/injectError.ts` |
| `notRegistered` | 500 | `SignalContractError` | no | yes | `signal/signalContractError.ts` |
| `notRegistered` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `notWritableState` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `nothingNamed` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `nullNotAllowed` | 500 | `AgentToolError` | no | yes | `store/agentic/agentToolError.ts` |
| `nullableLastArg` | 500 | `DocumentDeclarationError` | no | yes | `document/documentDeclarationError.ts` |
| `nullableLastArg` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `offsiteRefused` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `payloadTooLarge` | 413 | `AkanError` | no | yes | `base/akanError.ts` |
| `payloadTooLarge` | 413 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `planChanged` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `purchaseNotConfigured` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `readerStalled` | 500 | `EventStreamError` | no | yes | `common/eventStreamError.ts` |
| `redirect` | 303 | `AkanRedirectError` | no | yes | `client/routeControl.ts` |
| `redirect` | 307 | `AkanRedirectError` | no | yes | `client/routeControl.ts` |
| `redirect` | 308 | `AkanRedirectError` | no | yes | `client/routeControl.ts` |
| `redisUriMissing` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `refNameClash` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `remoteOAuth` | 502 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `remoteProtocol` | 502 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `remoteTooLarge` | 502 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `remoteUnauthorized` | 401 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `remoteUnavailable` | 502 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `remoteUrlRejected` | 502 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `renderAborted` | 499 | `AkanError` | no | yes | `base/akanError.ts` |
| `renderQueueFull` | 503 | `RscRenderRefusal` | no | yes | `server/shared/rscRenderRefusal.ts` |
| `renderQueueTimeout` | 503 | `RscRenderRefusal` | no | yes | `server/shared/rscRenderRefusal.ts` |
| `requestFailed` | set when thrown | `RestRequestError` | no | yes | `common/restRequestError.ts` |
| `requiredArgument` | 400 | `FetchClientError` | no | yes | `fetch/client/fetchClientError.ts` |
| `resourceFailed` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `roomKeyCycle` | 500 | `CommonValueError` | no | yes | `common/commonValueError.ts` |
| `roomTooLong` | 500 | `CommonValueError` | no | yes | `common/commonValueError.ts` |
| `routeArgInvalid` | 500 | `RouteArgError` | no | yes | `client/route/routeArgs.ts` |
| `routeArgPending` | 500 | `RouteArgPending` | no | yes | `client/route/routeArgs.ts` |
| `routeConflict` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `routeConflict` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `routeNotFound` | 404 | `AkanError` | no | yes | `base/akanError.ts` |
| `routeNotFound` | 404 | `RscRouteNotFound` | no | yes | `server/browser/rscClient.tsx` |
| `routeNotFound` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `routeOutsideSubRoutes` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `routerNotInitialized` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `routerNotReady` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `rpcDisposed` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `rscFetchFailed` | 502 | `AkanError` | no | yes | `base/akanError.ts` |
| `rscQueueOverflow` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `rscRedirectStarted` | 303 | `RscRedirectNavigationStarted` | no | yes | `server/browser/rscClient.tsx` |
| `rscWorkerFailed` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `rscWorkerStopped` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `runtimeNotRegistered` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `scalarNotFound` | 500 | `ScalarError` | no | yes | `base/scalarError.ts` |
| `searchMisconfigured` | 500 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `searchUnavailable` | 500 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `secretEnvInvalid` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `secretEnvMissing` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `secretRefused` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `secretStoreUnavailable` | 503 | `AkanError` | no | yes | `base/akanError.ts` |
| `serverOriginRefused` | 400 | `AkanError` | no | yes | `base/akanError.ts` |
| `serviceUnavailable` | 503 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `shutdownTimeout` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `sliceMismatch` | 500 | `UiError` | no | yes | `ui/uiError.ts` |
| `ssrDevRegistryMissing` | 500 | `SsrDevShimError` | no | yes | `server/hmr/browser/ssrDevShimError.ts` |
| `ssrDevScriptLoadFailed` | 500 | `SsrDevShimError` | no | yes | `server/hmr/browser/ssrDevShimError.ts` |
| `stageFailed` | 500 | `StageFailedError` | no | yes | `server/di/stageFailedError.ts` |
| `stateFactoryRequired` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `stateKeyNotRead` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `storageNotShared` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `tableMissing` | 500 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `targetRequired` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `tooManyRequests` | 429 | `Exception` | yes | no | `signal/exception.ts` |
| `toolFailed` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `toolRefused` | 500 | `UiError` | no | yes | `ui/uiError.ts` |
| `transferUnsupported` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `unauthorized` | 401 | `Exception.Unauthorized` | yes | no | `signal/exception.ts` |
| `undeclaredNull` | 500 | `FetchClientError` | no | yes | `fetch/client/fetchClientError.ts` |
| `undefinedItem` | 500 | `EnumLookupError` | no | yes | `base/enumLookupError.ts` |
| `undefinedReturn` | 500 | `SignalContractError` | no | yes | `signal/signalContractError.ts` |
| `unencodableValue` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `unevaluableQuery` | 500 | `DocumentQueryError` | no | yes | `document/documentQueryError.ts` |
| `unguardedEndpoint` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `unixSocketPathTooLong` | 500 | `UnixSocketPathTooLongError` | no | yes | `server/lifecycle/unixSocketPath.ts` |
| `unknownField` | 500 | `AgentToolError` | no | yes | `store/agentic/agentToolError.ts` |
| `unknownStateKey` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `unknownTool` | 500 | `UiError` | no | yes | `ui/uiError.ts` |
| `unmaskedResource` | 500 | `PromptError` | no | yes | `signal/mcp/promptError.ts` |
| `unmaskedState` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `unroutableLiveQuery` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `unserializableValue` | 500 | `ConstantValueError` | no | yes | `constant/constantValueError.ts` |
| `unstorableField` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `unstorableValue` | 400 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `unsupportedCatchAll` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `unsupportedEndpoint` | 500 | `FetchClientError` | no | yes | `fetch/client/fetchClientError.ts` |
| `unsupportedMediaType` | 415 | `Exception.UnsupportedMediaType` | yes | no | `signal/exception.ts` |
| `unsupportedReservedFile` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `unsupportedType` | 500 | `AgentToolError` | no | yes | `store/agentic/agentToolError.ts` |
| `untypedFilterArg` | 500 | `DocumentDeclarationError` | no | yes | `document/documentDeclarationError.ts` |
| `uploadUnavailable` | 500 | `FetchClientError` | no | yes | `fetch/client/fetchClientError.ts` |
| `usage` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `verifyFailed` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `workerNotConnected` | 500 | `AppWorkerError` | no | yes | `server/appWorkerError.ts` |
| `workerNotDeclared` | 500 | `AppWorkerError` | no | yes | `server/appWorkerError.ts` |
| `wrongTransport` | 500 | `SignalContractError` | no | yes | `signal/signalContractError.ts` |
| set when thrown | set when thrown | `Err` | yes | yes | `common/err.ts` |
| set when thrown | set when thrown | `Err.BadRequest` | yes | yes | `common/err.ts` |
| set when thrown | set when thrown | `Err.Conflict` | yes | yes | `common/err.ts` |
| set when thrown | set when thrown | `Err.Forbidden` | yes | yes | `common/err.ts` |
| set when thrown | set when thrown | `Err.NotFound` | yes | yes | `common/err.ts` |
| set when thrown | set when thrown | `Err.Unauthorized` | yes | yes | `common/err.ts` |
| set when thrown | 500 | `ForwardedError` | no | yes | `server/shared/forwardedError.ts` |

## Codes by status

An error coded by its status, such as an `Exception`, takes its code from `AkanError.codeOfStatus`:

| Status | Code | Reason |
|---|---|---|
| 400 | `badRequest` | Bad Request |
| 401 | `unauthorized` | Unauthorized |
| 403 | `forbidden` | Forbidden |
| 404 | `notFound` | Not Found |
| 409 | `conflict` | Conflict |
| 413 | `payloadTooLarge` | Payload Too Large |
| 415 | `unsupportedMediaType` | Unsupported Media Type |
| 429 | `tooManyRequests` | Too Many Requests |
| 500 | `internalError` | Internal Server Error |
| 502 | `badGateway` | Bad Gateway |
| 503 | `serviceUnavailable` | Service Unavailable |
| 504 | `gatewayTimeout` | Gateway Timeout |

Any other status is coded `http<status>`, with the reason `Internal Server Error` from 500 and `Request Failed`
below it.
