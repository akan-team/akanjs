---
"@akanjs/devkit": patch
---

A member that an object takes from a barrel (`import { Sparkline } from "@libs/util/ui"` in the file that makes the
object) brings its own file to the page that names it, not the whole barrel with every component of that library.

- The files a browser loads for a server-rendered page follow: the page brings the client file of that member alone.
- A component without a directive of its own, in a folder whose `"use client"` index passes it on, can be named by a
  server page. The build used to name the component's own file and refuse it for its hooks.
