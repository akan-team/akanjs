# Error Codes

- Source: /references/akanjs/errors
- Mirror: /llms/pages/references/akanjs/errors.md
- Section: references
- Category: AkanJS Reference
- Priority: P0

## Headings

- Error Codes (#error-codes)
- By Status (#by-status)
- Codes A Caller Meets (#caller-codes)
- base.error Keys (#base-error-keys)
- Every Code (#all-codes)

## Content

### Error Codes

Every failure the framework itself answers with carries a code. Branch on `error.code`, or on the `code` of the JSON you received, never on the message. The lists on this page are generated from the framework's sources.

**Code**

```json
{
  "error": "Payload Too Large",
  "statusCode": 413,
  "code": "payloadTooLarge",
  "timestamp": "2026-05-25T00:00:00.000Z"
}
```

**Your own failures are not here.** An app throws `Err` with a dictionary key, and the answer carries that key in `error`. Error Handling covers them.

**Production hides the message.** A framework error answers with its code and status, and `error` holds the status's reason. `akan start` and `AKAN_ERROR_DETAIL=1` keep the real message.

**In code, test with `is`.** `AkanError.is(error, "payloadTooLarge")` matches any framework error with that code. `AkanError` comes from `akanjs/base`.

### By Status

The status says what to do before the code does. An error thrown by status alone, such as a guard's refusal, takes the code in this table; any other status is coded `http<status>`.

Status

Code

What the caller does

- 400: The request is refused as sent. Fix the argument or the body; sending it again changes nothing.

- 401: No caller is signed in, or the session ended. Sign in again, then repeat the call.

- 403: The signed-in caller may not do this. Use an account that may, rather than retrying.

- 404: No endpoint at that path, or no record with that id. Check the path and the id.

- 409: The request collides with the current state. Read the state again before repeating it.

- 413: The body is over the server's limit. Send less, or raise the limit on the server.

- 415: The endpoint does not take this content type. Send the body in a type it declares.

- 429: Too many calls in the window. Wait for the time in `Retry-After`, then repeat.

- 500: A fault on the server, not in the request. The cause is in the server log, under the answer's `traceId`.

- 502: A server this one called failed or answered badly. Retry later; the request itself is fine.

- 503: The server or its database is away. Retry after `Retry-After`; without it a mutation may be half done.

- 504: The work took longer than its deadline. Retry later, or ask for less in one call.

### Codes A Caller Meets

These are the codes an HTTP, websocket or MCP caller is most likely to receive, with what each one asks of the caller.

Code

Status

Answered when

What the caller does

- routeNotFound: No endpoint at the API path, or a websocket message naming a route this server does not have. — Check the path and its prefix. A client built for another server version reloads.

- moduleNotMounted: The endpoint's module is not mounted on this server. Answered only where error detail is on, as under `akan start`. — Read the message: it names the module and why. A signal test passes `enableModules` to `configureSignalTest`.

- invalidMessage: A websocket frame that is not JSON, is not an object, has no `key`, or whose `data` is not an array. — Send through the generated client, which builds the frame, rather than writing one by hand.

- payloadTooLarge: A request body over the server's limit: 16 MiB by default, 128 MiB for an upload. — Send less, or set `AKAN_MAX_REQUEST_BODY` or `AKAN_MAX_UPLOAD_BODY` on the server.

- requiredArgument: The client was called without an argument the endpoint requires, so nothing was sent. — Pass the argument the message names.

- documentNotFound: A read by id, or a query that must find one, found no record. Its `error` is `base.error.documentNotFound`. — Check the id, and treat the record as gone.

- duplicateKey: A write repeats a value a `unique` index allows once. `data.field` names the field. — Ask for another value. Its `error` is `base.error.duplicate`, which already names the field.

- valueTooLong: An indexed text is longer than Postgres takes, about 870 letters. `data.field` names the field. — Ask for a shorter text, and give the field a `maxlength`. SQLite never refuses one.

- invalidFilter: A list query whose filter argument is missing, has the wrong shape or too many items, or names no filter. — Send the arguments the filter declares.

- unstorableValue: A value to store holds a string with U+0000 (NUL), which no database mode stores. — Remove the NUL character from the text before sending it.

- liveRoomLimit: A live list asked for more live rooms than the server follows. `data` holds the `limit` and what it is counted `per`. — A new list is not live: reload, or open fewer live lists. One that was live before a reconnect is asked for again.

- livePaused: A subscription to a live slice while an argument named in `.live({ pauseOn })` carries a value. — Nothing: the list updates by refetching instead of subscribing.

- authRequired: An MCP request for something guarded arrived with no `Authorization` header. — Finish the OAuth sign-in the answer points to, then repeat the request with the token.

- invalidArgument: An MCP tool call with an argument the tool does not declare, or a value its schema refuses. — Read the tool's input schema and call again with matching arguments.

- remoteUnauthorized: A remote MCP server the agent called asks for a sign-in. — Sign in to the remote server, then repeat the turn.

- remoteUrlRejected, remoteOAuth, remoteProtocol, remoteTooLarge, remoteUnavailable: A remote MCP server was refused by URL, failed OAuth setup, refused the request, answered too much, or did not answer. — Use an `https` URL with no credentials in it; for the rest, retry later or ask the remote's owner.

- invalidInsightQuery, insightTimeout: An insight query the database refuses, or one stopped at its time limit. It runs beside the server on both databases. — Send one statement without `;`, and narrow a query that times out.

- invalidStorageKey: A storage path that points outside the storage root. — Pass a key inside the root, with no `..` segment.

### base.error Keys

Some framework failures are answered like an app's own: `error` holds a `base.error.*` dictionary key, and the client shows its sentence. A missing argument arrives as `base.error.requiredArgument` with the argument's `name` in `data`.

Sentence

### Every Code

One row per error class and status. Most 500 rows never reach a caller: they stop a boot, a build or a declaration, and their message is in the server log.

**Code and status.** The caller gets the code, the status and, outside production, the message.

**Its own JSON.** The error is forwarded as it is, with its key and `data`. Where that JSON has no `code`, tell it apart by `error` and the status.

Error

Status

Answer

Codes

set when thrown

code and status

its own JSON

its own JSON, without `code`

by status

- base.error.serverUnreachable: Cannot reach the server. Check your connection and try again.

- base.error.serverUnavailable: The server is restarting. Please try again in a moment.

- base.error.gatewayTimeout: The server took too long to answer. Please try again in a moment.

- base.error.tooManyRequests: Too many requests. Please try again in {seconds, plural, one {# second} other {# seconds}}.

- base.error.liveRoomLimit: This list stopped updating live: the server follows as many live lists as it allows. Reload to see the latest.

- base.error.payloadTooLarge: The request is too large for the server to accept.

- base.error.requestFailed: That did not work. Please try again.

- base.error.forbidden: You do not have permission to do this.

- base.error.unexpectedResponse: The server returned an unexpected response ({status}).

- base.error.immutableField: {field} cannot be changed after creation.

- base.error.changedMeanwhile: Someone else changed {field} while you were editing. Save again to replace it.

- base.error.invalidArgument: {name} has an invalid value.

- base.error.requiredArgument: {name} is required.

- base.error.tooManyItems: {name} takes at most {max, plural, one {# item} other {# items}}.

- base.error.invalidField: {field} has an invalid value.

- base.error.duplicate: {field} is already in use.

- base.error.tooLong: {field} is too long.

- base.error.documentNotFound: The requested item does not exist.

- base.error.relationNotFound: The {model} that {field} refers to no longer exists.

- base.error.idempotencyInFlight: The same request is still being handled. Please try again in a moment.

- base.error.alreadyDone: This was already received, but its answer was lost.

- base.error.endpointClosed: {endpoint} is closed: the slice's guards name none that allows it.

- base.error.mutationInApp: The {app} app called {endpoint} while it loads, and an app may load with queries only.

- base.error.mutationInRender: {endpoint} was called while a page renders, which would run it for anyone who opens a link to the page. Call it from a user action, or pass { duringRender: true } as its option if the render must write.

- base.error.readOnlyDeployment: This server is read-only, so {endpoint} cannot run here.

- CsrDevRuntimeError (500, answers code and status, server/hmr/browser/csrDevRuntimeError.ts): acceptBeforeLoad, entryMissing, helpersMissing, moduleMissing

- MigrationError (500, answers code and status, server/migration/migrationError.ts): alreadyApplied, failed, invalidParam, irreversible, locked, notApplied, notFound, planChanged, usage, verifyFailed

- SnapshotCaptureError (500, answers code and status, server/ops/snapshotCaptureError.ts): alreadyExists, captureFailed, databaseMissing, invalidId, noUploadUrl, unsupportedDatabaseMode, uploadFailed

- AkanError (500, answers code and status, base/akanError.ts): alreadyInitialized, artifactMissing, buildFailed, cacheValueNotNumber, circularDependency, clientComponentOnServer, compressorNotInitialized, consoleDisabled, desktopAppRequired, duplicateRegistration, envProfileUnbuilt, invalidArtifact, invalidCascade, invalidConfig, invalidIdentity, invalidKey, invalidMetric, invalidRoute, invalidRscResponse, invalidSignal, ipcRequired, jobStalled, jobTimeout, listFailed, liveRoomTaken, missingFilterQuery, nonErrorThrown, notInitialized, notRegistered, redirectCircle, redisUriMissing, routeConflict, routerNotReady, rpcDisposed, rscQueueOverflow, rscWorkerFailed, rscWorkerStopped, secretEnvInvalid, secretEnvMissing, secretRefused, shutdownTimeout, storageNotShared, transferUnsupported, unencodableValue, unguardedEndpoint, unroutableLiveQuery

- WebkitError (500, answers code and status, webkit/webkitError.ts): appNotStarted, downloadUnsupported, guardNotBuilt, hostDeclined, hostFailed, hostTimeout, invalidAppModule, invalidPath, invalidRouteModule, invalidToolCall, noRootElement, noRootLayout, noRootRoute, passkeyFailed, passkeyHeldHere, purchaseNotConfigured, redirectCircle, routeNotFound, toolFailed

- OpsCommandError (500, answers code and status, server/ops/opsCommandError.ts): appRunning, jobsUnsupported, manifestRequired, noIdentity, noMigrateResult, noMigrations, notInMainJs, plaintextRefused, serverNotExported, unknownJob, usage

- McpAuthRequiredError (401, answers code and status, server/mcp/McpDispatcher.ts): authRequired

- ImageOptimizerError (502, answers code and status, server/web/imageOptimizerError.ts): badGateway

- Exception.BadRequest (400, answers its own JSON without code, signal/exception.ts): badRequest

- ImageOptimizerError (400, answers code and status, server/web/imageOptimizerError.ts): badRequest

- MigrationScriptError (500, answers code and status, server/migration/migrationScriptError.ts): baseColumn, duplicateParam, finalDelete, invalidBatchSize, invalidParamName, noSqlDialect, notDocField, readOnly, rowNotFound, serverNotBooted

- SignalDeclarationError (500, answers code and status, signal/signalDeclarationError.ts): baseMismatch, handlerAlreadySet, invalidArgOption, invalidArgType, invalidConcurrency, invalidErrors, invalidStream, liveAlreadySet, missingModel, missingSlice, nullableLastArg

- BrowserError (500, answers code and status, signal/browserError.ts): browserError

- BrowserScriptError (500, answers code and status, server/hmr/browserScriptError.ts): browserScriptBuildFailed

- AkanError (503, answers code and status, base/akanError.ts): builderUnavailable, fileGrantUnavailable, postgresLost, postgresSilent, postgresStalled, secretStoreUnavailable

- SignalContractError (500, answers code and status, signal/signalContractError.ts): bytesThroughAny, invalidStream, noHandler, notRegistered, undefinedReturn, wrongTransport

- SnapshotRestoreError (500, answers code and status, server/ops/snapshotRestoreError.ts): checksumMismatch, encryptedFile, fileMissing, integrityFailed, invalidManifest, noRestoreTarget, plaintextManifest

- ClientRuntimeError (500, answers code and status, client/clientRuntimeError.ts): clientOnly, deviceNotLoaded, dictionaryLate, dictionaryNotFound, nonErrorRefusal, offsiteRefused, routerNotInitialized, runtimeNotRegistered

- Exception.Conflict (409, answers its own JSON without code, signal/exception.ts): conflict

- BackupError (500, answers code and status, server/ops/backupError.ts): databaseDamaged, invalidConfig, noSpace, notProven, runFailed, targetFailed, targetRefused, unsupportedDatabaseMode

- DatabaseUnavailableError (503, answers code and status, service/databaseUnavailableError.ts): databaseLocked, databaseUnanswered, databaseUnreachable, databaseUnwritable

- ConfigValueError (500, answers code and status, base/configValueError.ts): databaseModeNotBuilt, databaseModeUnset, invalidDatabaseMode, invalidUrl, missingPublicEnv, noDatabaseMode

- StoreDeclarationError (500, answers code and status, store/storeDeclarationError.ts): derivedKeyConflict, duplicateStateKey, invalidComputedDeps, invalidDerivedState, invalidSilent, invalidStateType, notDerivedState, notRegistered, notWritableState, stateFactoryRequired

- StoreStateError (500, answers code and status, store/storeStateError.ts): derivedStateWrite, fieldNotReady, invalidStateValue

- DirectoryNotWritableError (500, answers code and status, service/predefinedAdaptor/directoryNotWritableError.ts): directoryNotWritable

- NoDocumentError (404, answers its own JSON without code, document/noDocumentError.ts): documentNotFound

- DuplicateKeyError (409, answers its own JSON, service/duplicateKeyError.ts): duplicateKey

- EnumLookupError (500, answers code and status, base/enumLookupError.ts): emptyEnum, notInEnum, notInList, undefinedItem

- AkanError (403, answers code and status, base/akanError.ts): fileGrantRefused

- DocumentDeclarationError (500, answers code and status, document/documentDeclarationError.ts): filterShadowsCrud, handlerAlreadySet, notRegistered, nullableLastArg, untypedFilterArg

- Exception.Forbidden (403, answers its own JSON without code, signal/exception.ts): forbidden

- Exception (504, answers its own JSON without code, signal/exception.ts): gatewayTimeout

- AgeEncryptionError (500, answers code and status, server/ops/ageEncryptionError.ts): headerMacMismatch, invalidKey, malformedHeader, malformedPayload, noMatchingIdentity, notAgeFile

- HostedAppError (500, answers code and status, server/hosted/hostedAppError.ts): hostedAppNotFound, hostedAppStartFailed, hostedAppStopped

- AgentSurfaceError (500, answers code and status, store/agent/agentSurfaceError.ts): imageAbsent, imageTooLarge, imageUnviewable, navigationKept, noRoute, noSection, nothingNamed, resourceFailed, stateKeyNotRead, targetRequired, unknownStateKey, unmaskedState

- RouteConventionError (500, answers code and status, common/routeConventionError.ts): implicitLocaleSegment, invalidDynamicSegment, invalidPageSource, invalidRouteKey, routeConflict, routeOutsideSubRoutes, unsupportedCatchAll, unsupportedReservedFile

- PromptError (502, answers code and status, signal/mcp/promptError.ts): inlineFailed

- InsightQueryError (504, answers its own JSON, service/insightQueryError.ts): insightTimeout

- InsightQueryError (500, answers code and status, service/insightQueryError.ts): insightUnavailable

- Exception.Error (500, answers its own JSON without code, signal/exception.ts): internalError

- McpArgumentError (400, answers code and status, server/mcp/McpExecutionContext.ts): invalidArgument

- AgentToolError (500, answers code and status, store/agentic/agentToolError.ts): invalidArgument, missingArgument, nullNotAllowed, unknownField, unsupportedType

- ConstantDeclarationError (500, answers code and status, constant/constantDeclarationError.ts): invalidCascade, invalidModelArgs, invalidModelType, invalidTextField, mapWithoutOf, notRegistered, refNameClash, unstorableField

- TimeZoneError (500, answers code and status, base/timeZoneError.ts): invalidDate, unknownTimeZone

- DocumentStoreError (500, answers code and status, service/documentStoreError.ts): invalidDocument, invalidQuery, invalidSchema, searchMisconfigured, searchUnavailable, tableMissing

- AkanError (400, answers code and status, base/akanError.ts): invalidFileGrant, invalidMessage, invalidStorageKey, serverOriginRefused

- FilterQueryError (400, answers code and status, document/filterMeta.ts): invalidFilter

- TunnelError (500, answers code and status, server/tunnel/tunnelError.ts): invalidGateway, neverConnected, refused

- InjectError (500, answers code and status, service/injectError.ts): invalidInject, notInitialized, notRegistered

- InvalidInputError (400, answers code and status, constant/invalidInputError.ts): invalidInput, missingInput

- InsightQueryError (400, answers its own JSON, service/insightQueryError.ts): invalidInsightQuery

- CommonValueError (500, answers code and status, common/commonValueError.ts): invalidJwt, invalidLocaleConfig, invalidVersion, roomKeyCycle, roomTooLong

- ClientRouteError (500, answers code and status, client/clientRouteError.ts): invalidPageApp, invalidPageConfig, invalidPagePrompt, invalidRouteChain, invalidRouteModule

- DocPathError (500, answers code and status, server/migration/docPathError.ts): invalidPath, notAnIndex, notAnObject, pathOverlap, unsetInArray

- PromptError (500, answers code and status, signal/mcp/promptError.ts): invalidPrompt, unmaskedResource

- DocumentQueryError (500, answers code and status, document/documentQueryError.ts): invalidQuery, loaderBatchMismatch, unevaluableQuery

- UiError (500, answers code and status, ui/uiError.ts): invalidSignalArg, missingRenderItem, noAgentSession, pictureNotRead, sliceMismatch, toolRefused, unknownTool

- ConstantValueError (500, answers code and status, constant/constantValueError.ts): invalidValue, missingValue, unserializableValue

- ScalarError (500, answers code and status, base/scalarError.ts): invalidValue, missingValue, scalarNotFound

- AkanError (409, answers code and status, base/akanError.ts): livePaused

- LiveRoomLimitError (429, answers its own JSON, service/liveRoomLimitError.ts): liveRoomLimit

- LogControlUnavailableError (503, answers code and status, server/logging/logTailClient.ts): logControlUnavailable

- AkanError (404, answers code and status, base/akanError.ts): moduleNotMounted, routeNotFound

- NavigationRefused (500, answers code and status, client/navigationGuards.ts): navigationRefused

- AkanNotFoundError (404, answers code and status, client/routeControl.ts): notFound

- Exception.NotFound (404, answers its own JSON without code, signal/exception.ts): notFound

- ImageOptimizerError (404, answers code and status, server/web/imageOptimizerError.ts): notFound

- FetchClientError (500, answers code and status, fetch/client/fetchClientError.ts): notRegistered, streamUnavailable, undeclaredNull, unsupportedEndpoint, uploadUnavailable

- AkanError (413, answers code and status, base/akanError.ts): payloadTooLarge

- ImageOptimizerError (413, answers code and status, server/web/imageOptimizerError.ts): payloadTooLarge

- EventStreamError (500, answers code and status, common/eventStreamError.ts): readerStalled

- AkanRedirectError (303, answers code and status, client/routeControl.ts): redirect

- AkanRedirectError (307, answers code and status, client/routeControl.ts): redirect

- AkanRedirectError (308, answers code and status, client/routeControl.ts): redirect

- RemoteError (502, answers code and status, server/remote/remoteError.ts): remoteOAuth, remoteProtocol, remoteTooLarge, remoteUnavailable, remoteUrlRejected

- RemoteError (401, answers code and status, server/remote/remoteError.ts): remoteUnauthorized

- AkanError (499, answers code and status, base/akanError.ts): renderAborted

- RestRequestError (status set when thrown, answers code and status, common/restRequestError.ts): requestFailed

- LogControlError (500, answers code and status, server/logging/logControlError.ts): requestFailed, socketClosed, socketInUse, unexpectedReply

- AkanError (502, answers code and status, base/akanError.ts): requestFailed

- FetchClientError (400, answers code and status, fetch/client/fetchClientError.ts): requiredArgument, streamNotReplayable

- RouteArgError (500, answers code and status, client/route/routeArgs.ts): routeArgInvalid

- RouteArgPending (500, answers code and status, client/route/routeArgs.ts): routeArgPending

- RscRouteNotFound (404, answers code and status, server/browser/rscMoveErrors.ts): routeNotFound

- RscFetchFailed (502, answers code and status, server/browser/rscMoveErrors.ts): rscFetchFailed

- RscRedirectNavigationStarted (303, answers code and status, server/browser/rscMoveErrors.ts): rscRedirectStarted

- ImageOptimizerError (503, answers code and status, server/web/imageOptimizerError.ts): serviceUnavailable

- SsrDevShimError (500, answers code and status, server/hmr/browser/ssrDevShimError.ts): ssrDevRegistryMissing, ssrDevScriptLoadFailed

- StageFailedError (500, answers code and status, server/di/stageFailedError.ts): stageFailed

- Exception (429, answers its own JSON without code, signal/exception.ts): tooManyRequests

- Exception.Unauthorized (401, answers its own JSON without code, signal/exception.ts): unauthorized

- UnixSocketPathTooLongError (500, answers code and status, server/lifecycle/unixSocketPath.ts): unixSocketPathTooLong

- DocumentStoreError (400, answers code and status, service/documentStoreError.ts): unstorableValue

- Exception.UnsupportedMediaType (415, answers its own JSON without code, signal/exception.ts): unsupportedMediaType

- ValueTooLongError (400, answers its own JSON, service/valueTooLongError.ts): valueTooLong

- AppWorkerError (500, answers code and status, server/appWorkerError.ts): workerNotConnected, workerNotDeclared

- Err (status set when thrown, answers its own JSON, common/err.ts): set when thrown

- Err.BadRequest (status set when thrown, answers its own JSON, common/err.ts): set when thrown

- Err.Conflict (status set when thrown, answers its own JSON, common/err.ts): set when thrown

- Err.Forbidden (status set when thrown, answers its own JSON, common/err.ts): set when thrown

- Err.NotFound (status set when thrown, answers its own JSON, common/err.ts): set when thrown

- Err.Unauthorized (status set when thrown, answers its own JSON, common/err.ts): set when thrown

- ForwardedError (500, answers code and status, server/shared/forwardedError.ts): set when thrown

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Respect server/client subpath boundaries when importing Akan APIs.

