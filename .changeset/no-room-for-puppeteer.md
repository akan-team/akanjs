---
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

`akan test-platforms`, which tests this repository on other systems, no longer sets anything aside for `puppeteer`: the
repository does not install it any more. The packages you install ask for nothing new and nothing less.
