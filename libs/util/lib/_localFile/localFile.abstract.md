# localFile Abstract
Serves the public files of a local blob storage as an HTTP Response.

## Rules
- A path that begins with `private/` is not served.
- What follows the endpoint in the pathname, without the query, is percent-decoded into the storage path. A path that leaves the
  public root once decoded (`..%2F` and the like) and a file that is not there both answer 404 `fileNotFound`.
- The service hands the storage stream on as it is and sets no Content-Type: Bun.serve takes it from the stored name's extension
  and answers a Range with 206. With one set, the API router would read and compress the whole body and ignore the Range.
- `nosniff` only stops the content from changing the declared type. A file stored as `.html` or `.svg` goes out as that type, so
  every answer but a PDF carries the CSP `default-src 'none'; style-src 'unsafe-inline'; sandbox`, which keeps scripts from
  running on the API's origin. `<img>` and `<video>` are not affected; a browser's PDF viewer refuses a sandboxed document.
