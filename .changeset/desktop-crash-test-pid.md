---
"@akanjs/native": patch
---

The macOS desktop self-test's web-process check (N2) ends the page's web content process with a SIGKILL to its pid. On
macOS 26, `_killWebContentProcess` ended it without telling the navigation delegate, so the page never loaded again
and `akan-native test macos` hung until its timeout.
