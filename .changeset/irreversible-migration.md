---
"akanjs": minor
---

feat(server): a migration that erases a value can declare itself irreversible, so its change log keeps no copy of it

A migration's change log keeps each value a write replaced, which is what the default rollback writes back. For a
migration that exists to erase a value, such as a leaked secret, that left the value in the log and one rollback away
from returning. `migration(title).irreversible("<reason>")` now logs each write's paths and new values but not the old
ones. The plan result (`irreversible`) and `ops migrate list` show the reason, and the reason enters the plan hash an
`apply --expect` checks. A rollback refuses the run before writing anything, with the new `MigrationError` code
`irreversible`, even once the script is gone; a run applied before the script declared it is refused too. A
migration cannot declare both `.irreversible()` and `.rollback()`.

Upgrade: `MigrationListItem` and `MigrationPlanResult` gain `irreversible: string | null`; code that builds one by hand
sets it to `null`. Plan hashes of migrations that do not declare it are unchanged.
