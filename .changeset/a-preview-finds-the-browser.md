---
"@akanjs/devkit": patch
---

`akan preview` finds the browser that `playwright install` left. It said that the machine has no browser, and stopped, where the only one was Playwright's `chromium_headless_shell`, which Bun starts without being told where it is. That met whoever installs the browser of a Linux CI with Playwright, and `--engine chrome` on a Mac without Chrome.

On a Mac and on Windows the message no longer tells to run `apt-get`.
