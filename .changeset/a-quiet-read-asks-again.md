---
"akanjs": patch
---

`untilAnswered` in `@libs/util/common` is a fetch policy for a read a page makes once, by itself, with nobody told when it
fails: `fetch.planOffer(untilAnswered)`. Such a read used to give up after one try, or after four with `retry`, so a page
opened on a train stayed half empty until it was loaded anew. With it the read is sent again, eight seconds apart at the
most, until the network answers; a request that hangs is given up after fifteen seconds, and a refusal such as a 403 is
an answer and ends it.

API-compatible: `untilAnswered` is new.
