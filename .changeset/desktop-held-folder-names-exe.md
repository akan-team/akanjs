---
"@akanjs/devkit": patch
---

When a Windows desktop build stops because the app built last is still running, its message names the program to quit by its .exe. A held .dll used to be the only file it named, such as `akan_native_desktop.dll`, which does not say which app to close. It now checks the .exe files first, and when the held file is a .dll it names the .exe beside it as the one to quit.
