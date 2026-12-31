---
"akanjs": patch
---

fix: what a store reads is for whoever is signed in as the answer comes

The answer to a list, to a record opened with `view` or `edit`, to a save or to a count no longer changes the store once
somebody else signed in, or the person signed out, since it was asked for. The action settles as before. A list is asked
for again for whoever signed in, and what the former person had selected goes with their rows; a list that the next one
may not see ends with no rows and no error. After a session that ended by
itself the answer lands, as before.

A form that is open while somebody else signs in keeps no draft of what is typed from then on.

An app's own action that writes what it fetched with `this.set` goes on as before: listen to `akan:auth` with `fromTab`
where it matters.

API-compatible: no export changed.
