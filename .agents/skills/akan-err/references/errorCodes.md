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

| Codes | Status | Error | Forwarded | Code on the wire | Source |
|---|---|---|---|---|---|
| `acceptBeforeLoad`, `entryMissing`, `helpersMissing`, `moduleMissing` | 500 | `CsrDevRuntimeError` | no | yes | `server/hmr/browser/csrDevRuntimeError.ts` |
| `alreadyApplied`, `failed`, `invalidParam`, `irreversible`, `locked`, `notApplied`, `notFound`, `planChanged`, `usage`, `verifyFailed` | 500 | `MigrationError` | no | yes | `server/migration/migrationError.ts` |
| `alreadyExists`, `captureFailed`, `databaseMissing`, `invalidId`, `noRoom`, `noUploadUrl`, `unsupportedDatabaseMode`, `uploadFailed` | 500 | `SnapshotCaptureError` | no | yes | `server/ops/snapshotCaptureError.ts` |
| `alreadyInitialized`, `artifactMissing`, `buildFailed`, `cacheValueNotNumber`, `circularDependency`, `clientComponentOnServer`, `compressorNotInitialized`, `consoleDisabled`, `desktopAppRequired`, `duplicateRegistration`, `envProfileUnbuilt`, `invalidArtifact`, `invalidCascade`, `invalidConfig`, `invalidIdentity`, `invalidKey`, `invalidMetric`, `invalidRoute`, `invalidRscResponse`, `invalidSignal`, `ipcRequired`, `jobStalled`, `jobTimeout`, `listFailed`, `liveRoomTaken`, `missingFilterQuery`, `nonErrorThrown`, `notInitialized`, `notRegistered`, `redirectCircle`, `redisUriMissing`, `routeConflict`, `routerNotReady`, `rpcDisposed`, `rscQueueOverflow`, `rscWorkerFailed`, `rscWorkerStopped`, `secretEnvInvalid`, `secretEnvMissing`, `secretRefused`, `shutdownTimeout`, `storageNotShared`, `transferUnsupported`, `unencodableValue`, `unguardedEndpoint`, `unroutableLiveQuery` | 500 | `AkanError` | no | yes | `base/akanError.ts` |
| `appNotStarted`, `downloadUnsupported`, `guardNotBuilt`, `hostDeclined`, `hostFailed`, `hostTimeout`, `invalidAppModule`, `invalidPath`, `invalidRouteModule`, `invalidToolCall`, `noRootElement`, `noRootLayout`, `noRootRoute`, `purchaseNotConfigured`, `redirectCircle`, `routeNotFound`, `toolFailed` | 500 | `WebkitError` | no | yes | `webkit/webkitError.ts` |
| `appRunning`, `jobsUnsupported`, `manifestRequired`, `noIdentity`, `noMigrateResult`, `noMigrations`, `notInMainJs`, `plaintextRefused`, `serverNotExported`, `unknownJob`, `unsupportedDatabaseMode`, `usage` | 500 | `OpsCommandError` | no | yes | `server/ops/opsCommandError.ts` |
| `authRequired` | 401 | `McpAuthRequiredError` | no | yes | `server/mcp/McpDispatcher.ts` |
| `badGateway` | 502 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `badRequest` | 400 | `Exception.BadRequest` | yes | no | `signal/exception.ts` |
| `badRequest` | 400 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `baseColumn`, `duplicateParam`, `finalDelete`, `invalidBatchSize`, `invalidParamName`, `noSqlDialect`, `notDocField`, `readOnly`, `rowNotFound`, `serverNotBooted` | 500 | `MigrationScriptError` | no | yes | `server/migration/migrationScriptError.ts` |
| `baseMismatch`, `handlerAlreadySet`, `invalidArgOption`, `invalidArgType`, `invalidConcurrency`, `invalidErrors`, `invalidStream`, `liveAlreadySet`, `missingHandler`, `missingModel`, `missingSlice`, `nullableLastArg` | 500 | `SignalDeclarationError` | no | yes | `signal/signalDeclarationError.ts` |
| `browserError` | 500 | `BrowserError` | no | yes | `signal/browserError.ts` |
| `browserScriptBuildFailed` | 500 | `BrowserScriptError` | no | yes | `server/hmr/browserScriptError.ts` |
| `builderUnavailable`, `fileGrantUnavailable`, `postgresLost`, `postgresSilent`, `postgresStalled`, `secretStoreUnavailable` | 503 | `AkanError` | no | yes | `base/akanError.ts` |
| `bytesThroughAny`, `invalidStream`, `noHandler`, `notRegistered`, `undefinedReturn`, `wrongTransport` | 500 | `SignalContractError` | no | yes | `signal/signalContractError.ts` |
| `checksumMismatch`, `encryptedFile`, `fileMissing`, `integrityFailed`, `invalidManifest`, `newerRelease`, `noRestoreTarget`, `noRoom`, `plaintextManifest`, `wrongKey` | 500 | `SnapshotRestoreError` | no | yes | `server/ops/snapshotRestoreError.ts` |
| `clientOnly`, `deviceNotLoaded`, `dictionaryLate`, `dictionaryNotFound`, `nonErrorRefusal`, `offsiteRefused`, `routerNotInitialized`, `runtimeNotRegistered`, `scriptNotLoaded` | 500 | `ClientRuntimeError` | no | yes | `client/clientRuntimeError.ts` |
| `conflict` | 409 | `Exception.Conflict` | yes | no | `signal/exception.ts` |
| `databaseConflict`, `databaseLocked`, `databaseUnanswered`, `databaseUnreachable`, `databaseUnwritable` | 503 | `DatabaseUnavailableError` | no | yes | `service/databaseUnavailableError.ts` |
| `databaseDamaged`, `invalidConfig`, `noSpace`, `notProven`, `runFailed`, `targetFailed`, `targetRefused`, `unsupportedDatabaseMode` | 500 | `BackupError` | no | yes | `server/ops/backupError.ts` |
| `databaseModeNotBuilt`, `databaseModeUnset`, `invalidDatabaseMode`, `invalidUrl`, `missingPublicEnv`, `noDatabaseMode` | 500 | `ConfigValueError` | no | yes | `base/configValueError.ts` |
| `derivedKeyConflict`, `duplicateStateKey`, `invalidComputedDeps`, `invalidDerivedState`, `invalidSilent`, `invalidStateType`, `notDerivedState`, `notRegistered`, `notWritableState`, `stateFactoryRequired` | 500 | `StoreDeclarationError` | no | yes | `store/storeDeclarationError.ts` |
| `derivedStateWrite`, `fieldNotReady`, `invalidStateValue` | 500 | `StoreStateError` | no | yes | `store/storeStateError.ts` |
| `directoryNotWritable` | 500 | `DirectoryNotWritableError` | no | yes | `service/predefinedAdaptor/directoryNotWritableError.ts` |
| `documentNotFound` | 404 | `NoDocumentError` | yes | no | `document/noDocumentError.ts` |
| `duplicateKey` | 409 | `DuplicateKeyError` | yes | yes | `service/duplicateKeyError.ts` |
| `emptyEnum`, `notInEnum`, `notInList`, `undefinedItem` | 500 | `EnumLookupError` | no | yes | `base/enumLookupError.ts` |
| `fileGrantRefused` | 403 | `AkanError` | no | yes | `base/akanError.ts` |
| `filterShadowsCrud`, `handlerAlreadySet`, `notRegistered`, `nullableLastArg`, `untypedFilterArg` | 500 | `DocumentDeclarationError` | no | yes | `document/documentDeclarationError.ts` |
| `forbidden` | 403 | `Exception.Forbidden` | yes | no | `signal/exception.ts` |
| `gatewayTimeout` | 504 | `Exception` | yes | no | `signal/exception.ts` |
| `gatewayTimeout` | 504 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `headerMacMismatch`, `invalidKey`, `malformedHeader`, `malformedPayload`, `noMatchingIdentity`, `notAgeFile` | 500 | `AgeEncryptionError` | no | yes | `server/ops/ageEncryptionError.ts` |
| `hostedAppNotFound`, `hostedAppStartFailed`, `hostedAppStopped` | 500 | `HostedAppError` | no | yes | `server/hosted/hostedAppError.ts` |
| `http499` | 499 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `imageAbsent`, `imageTooLarge`, `imageUnviewable`, `navigationKept`, `noRoute`, `noSection`, `nothingNamed`, `resourceFailed`, `stateKeyNotRead`, `targetRequired`, `unknownStateKey`, `unmaskedState` | 500 | `AgentSurfaceError` | no | yes | `store/agent/agentSurfaceError.ts` |
| `implicitLocaleSegment`, `invalidDynamicSegment`, `invalidPageSource`, `invalidRouteKey`, `routeConflict`, `routeOutsideSubRoutes`, `unsupportedCatchAll`, `unsupportedReservedFile` | 500 | `RouteConventionError` | no | yes | `common/routeConventionError.ts` |
| `inlineFailed` | 502 | `PromptError` | no | yes | `signal/mcp/promptError.ts` |
| `insightTimeout` | 504 | `InsightQueryError` | yes | yes | `service/insightQueryError.ts` |
| `insightUnavailable` | 500 | `InsightQueryError` | no | yes | `service/insightQueryError.ts` |
| `internalError` | 500 | `Exception.Error` | yes | no | `signal/exception.ts` |
| `invalidArgument` | 400 | `McpArgumentError` | no | yes | `server/mcp/McpExecutionContext.ts` |
| `invalidArgument`, `missingArgument`, `nullNotAllowed`, `unknownField`, `unsupportedType` | 500 | `AgentToolError` | no | yes | `store/agentic/agentToolError.ts` |
| `invalidCascade`, `invalidModelArgs`, `invalidModelType`, `invalidTextField`, `mapWithoutOf`, `notRegistered`, `refNameClash`, `unstorableField` | 500 | `ConstantDeclarationError` | no | yes | `constant/constantDeclarationError.ts` |
| `invalidDate`, `invalidTime`, `unknownTimeZone` | 500 | `TimeZoneError` | no | yes | `base/timeZoneError.ts` |
| `invalidDocument`, `invalidQuery`, `invalidSchema`, `searchMisconfigured`, `searchUnavailable`, `tableMissing` | 500 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `invalidFileGrant`, `invalidMessage`, `invalidStorageKey`, `serverOriginRefused` | 400 | `AkanError` | no | yes | `base/akanError.ts` |
| `invalidFilter` | 400 | `FilterQueryError` | no | yes | `document/filterMeta.ts` |
| `invalidGateway`, `neverConnected`, `refused` | 500 | `TunnelError` | no | yes | `server/tunnel/tunnelError.ts` |
| `invalidInject`, `notInitialized`, `notRegistered` | 500 | `InjectError` | no | yes | `service/injectError.ts` |
| `invalidInput`, `missingInput` | 400 | `InvalidInputError` | no | yes | `constant/invalidInputError.ts` |
| `invalidInsightQuery` | 400 | `InsightQueryError` | yes | yes | `service/insightQueryError.ts` |
| `invalidJwt`, `invalidLocaleConfig`, `invalidVersion`, `roomKeyCycle`, `roomTooLong` | 500 | `CommonValueError` | no | yes | `common/commonValueError.ts` |
| `invalidPageApp`, `invalidPageConfig`, `invalidPagePrompt`, `invalidRouteChain`, `invalidRouteModule` | 500 | `ClientRouteError` | no | yes | `client/clientRouteError.ts` |
| `invalidPath`, `notAnIndex`, `notAnObject`, `pathOverlap`, `unsetInArray` | 500 | `DocPathError` | no | yes | `server/migration/docPathError.ts` |
| `invalidPrompt`, `unmaskedResource` | 500 | `PromptError` | no | yes | `signal/mcp/promptError.ts` |
| `invalidQuery`, `loaderBatchMismatch`, `unevaluableQuery` | 500 | `DocumentQueryError` | no | yes | `document/documentQueryError.ts` |
| `invalidSignalArg`, `missingRenderItem`, `noAgentSession`, `pictureNotRead`, `sliceMismatch`, `toolRefused`, `unknownTool` | 500 | `UiError` | no | yes | `ui/uiError.ts` |
| `invalidValue`, `missingValue`, `unserializableValue` | 500 | `ConstantValueError` | no | yes | `constant/constantValueError.ts` |
| `invalidValue`, `missingValue`, `scalarNotFound` | 500 | `ScalarError` | no | yes | `base/scalarError.ts` |
| `livePaused` | 409 | `AkanError` | no | yes | `base/akanError.ts` |
| `liveRoomLimit` | 429 | `LiveRoomLimitError` | yes | yes | `service/liveRoomLimitError.ts` |
| `logControlUnavailable` | 503 | `LogControlUnavailableError` | no | yes | `server/logging/logTailClient.ts` |
| `moduleNotMounted`, `routeNotFound` | 404 | `AkanError` | no | yes | `base/akanError.ts` |
| `navigationRefused` | 500 | `NavigationRefused` | no | yes | `client/navigationGuards.ts` |
| `notFound` | 404 | `AkanNotFoundError` | no | yes | `client/routeControl.ts` |
| `notFound` | 404 | `Exception.NotFound` | yes | no | `signal/exception.ts` |
| `notFound` | 404 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `notRegistered`, `streamUnavailable`, `undeclaredNull`, `unsupportedEndpoint`, `uploadUnavailable` | 500 | `FetchClientError` | no | yes | `fetch/client/fetchClientError.ts` |
| `payloadTooLarge` | 413 | `AkanError` | no | yes | `base/akanError.ts` |
| `payloadTooLarge` | 413 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `readerStalled` | 500 | `EventStreamError` | no | yes | `common/eventStreamError.ts` |
| `redirect` | 303 | `AkanRedirectError` | no | yes | `client/routeControl.ts` |
| `redirect` | 307 | `AkanRedirectError` | no | yes | `client/routeControl.ts` |
| `redirect` | 308 | `AkanRedirectError` | no | yes | `client/routeControl.ts` |
| `remoteOAuth`, `remoteProtocol`, `remoteTooLarge`, `remoteUnavailable`, `remoteUrlRejected` | 502 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `remoteUnauthorized` | 401 | `RemoteError` | no | yes | `server/remote/remoteError.ts` |
| `renderAborted` | 499 | `AkanError` | no | yes | `base/akanError.ts` |
| `requestFailed` | set when thrown | `RestRequestError` | no | yes | `common/restRequestError.ts` |
| `requestFailed`, `socketClosed`, `socketInUse`, `unexpectedReply` | 500 | `LogControlError` | no | yes | `server/logging/logControlError.ts` |
| `requestFailed` | 500 | `RestRequestError` | no | yes | `common/restRequestError.ts` |
| `requestFailed` | 502 | `AkanError` | no | yes | `base/akanError.ts` |
| `requiredArgument`, `streamNotReplayable` | 400 | `FetchClientError` | no | yes | `fetch/client/fetchClientError.ts` |
| `routeArgInvalid` | 500 | `RouteArgError` | no | yes | `client/route/routeArgs.ts` |
| `routeArgPending` | 500 | `RouteArgPending` | no | yes | `client/route/routeArgs.ts` |
| `routeNotFound` | 404 | `RscRouteNotFound` | no | yes | `server/browser/rscMoveErrors.ts` |
| `rscFetchFailed` | 502 | `RscFetchFailed` | no | yes | `server/browser/rscMoveErrors.ts` |
| `rscRedirectStarted` | 303 | `RscRedirectNavigationStarted` | no | yes | `server/browser/rscMoveErrors.ts` |
| `rscWorkerFailed`, `rscWorkerStopped` | set when thrown | `AkanError` | no | yes | `base/akanError.ts` |
| `serialPortClosed`, `serialPortDenied`, `serialPortInUse`, `serialPortNoLine`, `serialPortNotFound`, `serialPortSettingRefused`, `serialPortUnplugged` | 500 | `SerialPortError` | no | yes | `server/serial/serialPortError.ts` |
| `serviceUnavailable` | 503 | `ImageOptimizerError` | no | yes | `server/web/imageOptimizerError.ts` |
| `ssrDevRegistryMissing`, `ssrDevScriptLoadFailed` | 500 | `SsrDevShimError` | no | yes | `server/hmr/browser/ssrDevShimError.ts` |
| `stageFailed` | 500 | `StageFailedError` | no | yes | `server/di/stageFailedError.ts` |
| `tooManyRequests` | 429 | `Exception` | yes | no | `signal/exception.ts` |
| `transactionUndone` | 500 | `TransactionUndoneError` | no | yes | `service/predefinedAdaptor/sql/TransactionUndoneError.ts` |
| `unauthorized` | 401 | `Exception.Unauthorized` | yes | no | `signal/exception.ts` |
| `unixSocketPathTooLong` | 500 | `UnixSocketPathTooLongError` | no | yes | `server/lifecycle/unixSocketPath.ts` |
| `unstorableValue` | 400 | `DocumentStoreError` | no | yes | `service/documentStoreError.ts` |
| `unsupportedMediaType` | 415 | `Exception.UnsupportedMediaType` | yes | no | `signal/exception.ts` |
| `valueTooLong` | 400 | `ValueTooLongError` | yes | yes | `service/valueTooLongError.ts` |
| `workerNotConnected`, `workerNotDeclared` | 500 | `AppWorkerError` | no | yes | `server/appWorkerError.ts` |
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
