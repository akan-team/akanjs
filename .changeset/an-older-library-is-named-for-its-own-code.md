---
"@akanjs/cli": patch
---

`akan verify` no longer blames an older library for a type error in code you wrote there yourself. In a library that is
of an earlier release it named `akan update-library` beside every type error, also for a new file or line of your own,
where the update changes nothing. Where it cannot tell whose code it is, it now says so.
