---
"akanjs": patch
---

A shared link shows its picture where the picture was uploaded to the app. The default `/robots.txt` closes the API prefix, and a file kept in the app's own storage has its address there, so a service that obeys the file, as X, LinkedIn and image search do, left out an uploaded `og:image`. The default file now has `Allow: /api/localFile/getBlob/` as well, under the app's own API prefix. That opens every uploaded file, not pictures alone, to a service that obeys the file: a document linked from a public page may turn up in a search. An address nobody links to is not found that way, and `robots.txt` never kept anyone else from it.

The rest of the API stays closed, and a `robots.txt` of your own in `public/` is served as you wrote it: add the line there.
