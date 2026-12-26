---
"@akanjs/language": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
"akanjs": patch
---

`akan verify` names a stored field that changed without a migration. Rename a field of a stored model, give it another
type, or add a required one, and rows written before read as empty there, while every check passed. Now a warning
(`akan.migration.missing`) names the field, says what stored rows hold, and gives the command that starts the migration.
It ends when the same change adds a file to the app's `script/migration/`. A new field that is optional or has a default
is not named, nor is a field that is only removed. A library's field is named too, also in an app that extends the model
with `...user.inputs`. A warning does not fail `akan verify`.

In GitHub Actions a full checkout (`fetch-depth: 0`) does not say which branch is the default. Where that is neither `main`
nor `master`, `akan verify` and `akan lint` compared a pull request with itself. They compare it with its target branch now,
so lint can name a raised `akan.baseline.json` entry there that it let pass.

`akan migrate <app> check`, or `bun main.js ops migrate check` in a built image, counts the stored rows with no value in
a field the release requires. Run the new release's before the deploy.

API-compatible: `migrationActions` gains `check`, and `MigrationRunner.missingFields()`, `RawDocumentTable.countMissing()`,
`DatabaseRegistry.getDatabases()` and the type `MigrationMissingField` are new. Nothing is removed or changed.
