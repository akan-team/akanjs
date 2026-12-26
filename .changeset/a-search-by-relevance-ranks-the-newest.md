---
"akanjs": patch
---

**The order of some searches changes.** On SQLite, a search by `relevance` that finds more than 20,000 rows now ranks the newest 20,000 of them. The older ones come after these, from the newest back, even where one of them fits better. The pages and the count still hold every match. Before, each match was scored for every page, and nothing else was answered meanwhile: in a million rows, a page for a word that 180,000 rows have took about 810 ms and now takes about 90 ms, and one for the first two letters of a word, with 410,000 matches, took about 1,730 ms and now takes about 210 ms.

A search that finds 20,000 rows or fewer gives the same rows in the same order as before. So does one with another condition beside the text, such as a status, unless that condition is a value of a field that leads an index, such as a tenant's id. A list read whole, without a limit, still holds every match. Postgres is not changed. While a server of an earlier release runs beside this one, the two may give different orders for such a word.

API-compatible: `SearchHits` has an optional `newest` and `SearchQuery` an optional `isAll`; a search engine that knows neither scores every match as before.
