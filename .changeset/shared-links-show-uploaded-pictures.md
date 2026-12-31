---
"akanjs": patch
---

A shared link shows its picture where the picture was uploaded to the app. The default `/robots.txt` closes the API prefix, and a file kept in the app's own storage has its address there, so a service that obeys the file, as X, LinkedIn and image search do, left out an uploaded `og:image`. The default file now has `Allow: /api/localFile/getBlob/` as well, under the app's own API prefix. The rest of the API stays closed, and a `robots.txt` of your own in `public/` is served as you wrote it: add the line there.
