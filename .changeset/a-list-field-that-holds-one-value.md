---
"akanjs": patch
---

A field that becomes a list, as from `String` to `[String]`, keeps working over the rows written before. Such a row holds one value where the model now declares a list: that value now counts as the list of it everywhere, in a filter, an update, an insight, a read, a save and a live list, on SQLite and on Postgres. Until now one such text made every filter and update of the field fail on SQLite with `malformed JSON`, `u.pull()` failed on Postgres and took an object apart on SQLite, `q.has()` missed some values, and a page read a text where its type said a list. No migration is needed: the next save of a document writes its list out. An index on the list is used as before; the table SQLite keeps beside a list field that `schema.index()` names takes in the rows it left out, in the background after the first start.

A filter that leaves a value out, such as `q.notOneOf()`, now leaves such a row out too, and `q.eq()` with one value, which no list equals, no longer finds it: ask with `q.has()`.

A list where the model declares one value stays what it is: it equals no value, and no filter or sort fails by it.

API-compatible: `arrayHas`, `arrayHasAny` and `applyUpdate` of a SQL dialect are given one more, optional argument, and a dialect that leaves it out keeps compiling and answers as before.
