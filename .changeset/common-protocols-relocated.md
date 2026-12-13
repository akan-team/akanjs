---
"akanjs": minor
"@akanjs/code": minor
"@akanjs/devkit": minor
---

Three single-consumer protocols leave `akanjs/common`, and `akanjs/service` stops exporting engine internals.

The code-agent wire moves to the new browser-safe entry `@akanjs/code/wire`. Import `CodeTranscript`,
`CodeTranscriptPart`, every `CodeAgent*` type of the wire and profile (`CodeAgentEvent`, `CodeAgentCommand`,
`CodeAgentFrame`, `CodeAgentProfile`, `CodeAgentPresetName`, `CodeAgentBuiltinTool` and the rest), and
`codeAgentClip`, `codeAgentEventLabel`, `codeAgentEventPersistence`, `codeAgentLabelChars`, `codeAgentOutputChars`,
`codeAgentRenderAnswer`, `codeAgentSessionName`, `codeAgentShouldPersist`, `codeAgentWireVersion`, `isCodeAgentReply`,
`codeAgentPresets`, `codeAgentDeniedPaths`, `codeAgentReadOnlyBuiltins` and `isCodeAgentPresetName` from
`@akanjs/code/wire` instead of `akanjs/common`. `CodeAgentClient` and `CodeAgentTransport` are removed: nothing
used them.

The pipeline plan contract moves to `@akanjs/devkit/pipeline`: `PipelinePlanSchema`, `PipelinePattern`,
`PipelineNames`, `PipelineValueReader`, `PipelineValueProblem`, the plan types (`PipelinePlan`, `PipelinePlanResult`,
`PipelinePlanPhase`, `PipelinePlanStage`, `PipelinePlanStep` and their step, slot, source, retry and post types,
`PipelineDiagnostic`, `PipelineSkip`) and the value lists (`pipelineActions`, `pipelineActionNames`,
`pipelineMilestones`, `pipelineTriggers`, `pipelineOtaPlatforms`, `pipelineDesktopOtaSystems`,
`pipelineDesktopOtaArchs`, `pipelinePlanSlots`, `pipelinePlanLimits`, `pipelinePlanVersion`, `pipelineRuntimeEnv`,
`pipelineReservedEnv`). The vocabulary an `akan.config.ts` `pipeline` uses — `PipelineMilestone`, `PipelineTrigger`,
`PipelineActionName`, `PipelineOtaPlatform`, `PipelineDesktopOtaPlatform`, `PipelineDesktopOtaSystem`,
`PipelineDesktopOtaArch` and `PipelinePlanContext` — is now a type exported from `akanjs`, beside `AppPipelineConfig`
and `WorkspacePipelineConfig`, and `@akanjs/devkit/pipeline` exports the same types. A config that imported one of
them from `akanjs/common` imports it from `akanjs`.

The tunnel wire (`tunnelWireContract`, `tunnelCloseCode`, `tunnelWsPayload`, `tunnelForwardedHeaders`,
`tunnelHopByHopHeaders` and the `Tunnel*Frame`, `TunnelHeaderList`, `TunnelResetCode`, `TunnelStreamKind`,
`TunnelWsPayloadKind` types) is no longer exported from `akanjs/common`, and `akanjs/server/tunnel` exports only
`TunnelAgent` and `TunnelAgentOptions`; `TunnelDataSocket`, the stream classes and their helpers are internal.

`akanjs/service` names its predefined-adaptor exports and no longer exports these 41 internals of the LLM dialects,
search, SQL and SQLite engines and the websocket adaptor: `AnthropicRequestBody`, `AnthropicSentBody`,
`AnthropicTool`, `AnthropicToolChange`, `AnthropicToolMessage`, `AnthropicTools`, `OpenaiAnswer`, `OpenaiMessage`,
`OpenaiToolCall`, `DEFAULT_SEARCH_MAX_LENGTH`, `DEFAULT_SEARCH_MAX_TERMS`, `DEFAULT_SEARCH_WEIGHTS`, `OPTIMIZE_CRON`,
`OPTIMIZE_CRON_KEY`, `RETRY_INTERVAL_KEY`, `RETRY_INTERVAL_MS`, `parseSearchEnabled`, `DOC_TABLE`, `FTS_TABLE`,
`Fts5SearchEngine`, `PostgresSearchEngine`, `SearchEngine`, `SearchIndexOwner`, `SearchQuery`, `StatementCall`,
`StatementVerb`, `MigrationLedgerTable`, `RawFilterOperators`, `AkanSqlStatement`, `SqlResultRows`,
`AfterCommitOptions`, `InsightSession`, `DocumentDatabaseOwner`, `SolidEnv`, `SolidValueType`, `decodeSolidValue`,
`encodeSolidValue`, `openSolidDatabase`, `toEpochMs`, `WsRedisEventHandler` and `WsSocketData`. Adaptor classes,
their option types, `OpenaiDialect`, `LlmContext` and the rest stay.

In `@akanjs/code`, a `CodeTuiCommand` now carries its own `run` (and optional `aliases`) and the terminal UI
dispatches from `CodeTuiCommands.all`; `CodeTuiCommands.run(line, ctx)` and the `CodeTuiCommandContext` type are new.
`@akanjs/code/host` exports `officeFlags` and `OfficeFlags`, the one flag table `host/office.ts` parses and prints its
usage from; every akan-office flag and short flag is unchanged, and `--rpc-bind-any` and `--no-rpc-token` now have a
usage line each.
