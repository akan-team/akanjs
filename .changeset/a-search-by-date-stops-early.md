---
"akanjs": patch
---

On SQLite, a text search listed by date or by another indexed sort no longer reads every match for one page. For a word that many rows have, it reads along the sort and stops when the page is full. With 180,000 matches in a million rows a page took about 570 ms and now takes about 55 ms. Counting the matches of a search without another filter takes a third of the time. The rows, their order and the counts are the same.

API-compatible: `SearchJoin` and what a search engine's `join` returns have one more optional member, `hits`, and `SearchQuery` has an optional `isWhole`; an engine that knows neither reads as before.
