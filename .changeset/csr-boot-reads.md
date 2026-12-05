---
"akanjs": minor
---

perf(devkit): a built CSR page sends its start's reads before its bundle has run

A CSR page sent its first request only once its whole bundle had been read and run, and the reads of a start then went
out in the order the code reached them: the account, then the layouts' and the page's reads, then what those answers
asked for. `akan build` now writes a first script of about 20 kB beside the chunks. As a page starts, `BootReads`
records the GET requests it sends until none is out for a moment or the visitor first touches the page, as URLs and
headers without the token, in the WebView's local storage. At the next start the first script sends them all at once,
with the token from the device's credential store, while the bundle is still loading; the request the page then makes
for the same URL under the same headers takes the response already on its way. It is that request sent early, not an
answer kept from the last start: a read the page no longer asks for is sent once and dropped from the next record.

Measured on a production app (ZiPR) on a Galaxy S23 over Wi-Fi, signed in, the same source built with and without this
change, three rounds of cold starts: the first script was loaded 120ms into the page and its 20 reads were out by
190ms and answered by 435ms, where the page's first request had gone out at about 855ms and the last of the chain at
about 1,110ms. The largest content showed at 1,382 to 1,392ms where it had at 1,528 to 1,538ms, and the home's content
1,575 to 1,580ms after launch for 1,695 to 1,732ms. First paint did not move. A slower network gains more: the chain's
five round trips no longer wait on one another.

A write sent before a read is taken drops the early responses, so a read that follows a write is sent anew. The token
goes only to the page's own origin and the server the app was built or launched to call. The record is tagged with a
hash of the token's claims, replayed only for that account, and removed by `resetAuth`. An early response no request
takes within 10 seconds is aborted. At most 48 reads are recorded.

The recorder rides in the first script alone: `HttpClient`, `resetAuth` and `bootCsr` reach it through a slot on
`globalThis`, so server bundles and pages that replay nothing carry none of it.

Upgrade: rebuild the app; no code change is needed. The dev CSR artifact and MCP App views are unchanged. `bootCsr`'s
second argument may carry `bootReads`, which the generated entry sets.
A query endpoint called at start is now called once more at the next start when the page stops asking for it between
the two, so a query that is not safe to repeat should be a mutation, as before.
