---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A workspace's `.husky/pre-commit` now runs on `git commit`. The workspace had the hook file but git never ran it, since nothing set `core.hooksPath` and the template names no husky. `create-akan-workspace` now makes the hook executable and sets `core.hooksPath` to `.husky` in the repository it creates, and never in an outer repository the workspace sits inside. In an existing workspace `akan doctor` warns (`git-hook-not-wired`) when the hook is there but git is not set to run it or the file is not executable, and `akan repair lint` fixes both.
