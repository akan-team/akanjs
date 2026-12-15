---
"@akanjs/native": patch
---

The dev gateway behind `akan start-ios` and `akan start-android` passes the dev server's compression through instead of asking for plain bytes. A phone pulls the CSR dev bundle over Wi-Fi on every launch, and plain it was tens of MB (46 MB against 7 MB brotli for one app), so a real iPhone sat on a black screen for about a minute after the splash. iOS gets brotli and Android gzip, which their HTTP clients unpack; a page the gateway rewrites is unpacked first, and a request without `Accept-Encoding` still gets plain bytes.
