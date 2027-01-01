---
"akanjs": patch
---

A form is usable again when the line goes silent under a photo. A connection that answers nothing, such as the Wi-Fi of a train, left the file field loading and Save disabled for good, even after the line was back. Now an upload of which nothing has gone out for a minute ends as it does on a lost line: the form says that the server cannot be reached, Save works, and the file can be chosen again.

A slow line is not a silent one: an upload goes on for as long as some of it, or of another upload of the page, goes out. After the last byte the server has ten minutes to answer, or the endpoint's own `timeout` if that is longer. It ends before that, after two minutes, only where the server answers nothing else either.

A page now sends files by `XMLHttpRequest`, as `fetch` does not tell how far a body is. An app that wraps or replaces `fetch`, in its pages or its tests, no longer sees its uploads there. An endpoint that answers with a `ByteStream` still goes by `fetch`.
