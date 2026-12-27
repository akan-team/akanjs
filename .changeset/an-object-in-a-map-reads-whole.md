---
"akanjs": patch
---

A value object held in a `Map` field, `stops: field(Map, { of: Stop })`, is read and written as one in a plain field is.
Its dates came out of the database as numbers, so a service that compared one threw, although the type says `Dayjs`. A
field left out had neither its default nor `null`: a filter on `"stops.home.floor"` missed the row, and an object stored
before its class gained a field read `undefined` there.

A `Map` of such objects is answered with ISO text for their dates, as everywhere else, where it was the number. A page and
`fetch` read both.

API-compatible: no declaration changes.
