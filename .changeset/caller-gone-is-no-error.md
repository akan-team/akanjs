---
"akanjs": patch
---

The error log no longer fills with callers who left, nor says one page failure twice:

- An upload the browser cut short was a `500` with an `ERROR` line, and so was a body that is no multipart form. Both
  are `400` now, as a JSON body that does not parse already was, and write no error line. A body over the limit is
  still `413`.
- A `ByteStream` download whose caller closed it while the source was working on the next bytes logged
  `stopped streaming: … Controller is already closed`. It ends quietly; a source that fails while the caller is still
  there is logged as before.
- A page error a server component threw was logged by the RSC worker with its message and digest, and again by the HTML
  render with React's stand-in text. Only the first line is written.
