---
"akanjs": minor
---

Failures in the server's ops, migration, log tail and tunnel code now carry a code, as the rest of `akanjs/server`
already did. New classes: `AgeEncryptionError` (`notAgeFile`, `malformedHeader`, `headerMacMismatch`,
`noMatchingIdentity`, `malformedPayload`, `invalidKey`), `SnapshotCaptureError` (`invalidId`,
`unsupportedDatabaseMode`, `alreadyExists`, `databaseMissing`, `captureFailed`, `noUploadUrl`, `uploadFailed`),
`SnapshotRestoreError` (`invalidManifest`, `plaintextManifest`, `noRestoreTarget`, `encryptedFile`, `fileMissing`,
`checksumMismatch`, `integrityFailed`), `OpsCommandError` (`manifestRequired`, `appRunning`, `notInMainJs`,
`serverNotExported`, `noMigrations`, `plaintextRefused`, `noIdentity`, `noMigrateResult`), `DocPathError`
(`invalidPath`, `notAnObject`, `notAnIndex`, `unsetInArray`, `pathOverlap`), `MigrationScriptError`
(`invalidParamName`, `duplicateParam`, `serverNotBooted`, `noSqlDialect`, `invalidBatchSize`, `baseColumn`,
`notDocField`, `rowNotFound`, `finalDelete`, `readOnly`), `LogControlError` (`socketInUse`, `socketClosed`,
`unexpectedReply`, `requestFailed`) and `TunnelError` (`invalidGateway`, `refused`, `neverConnected`). `akanjs/server`
exports `DocPathError` and `MigrationScriptError`, and `akanjs/server/tunnel` exports `TunnelError`. Messages are
unchanged, so a check on the message still matches; branch on `error.code` or `<Class>.is(error)` instead. What
`ops` prints and its exit codes are unchanged, and a migration script's own mistake still reports the code `failed` in
the migrate result. The `errorCodes` guideline lists every new code, now one row per error class with its codes
together, so it still fits one read.
