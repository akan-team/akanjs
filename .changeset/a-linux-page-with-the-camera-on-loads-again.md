---
"@akanjs/native": patch
---

A page of a Linux app that shows the camera in a `<video>` could now and then freeze for good as it loaded again, such as
after an update or with `location.reload()`. The app's window stops the camera first now.

In your own code, call `stop()` on the tracks before you clear the video's `srcObject`. The other way round, WebKitGTK, the
system's web engine, can still freeze the page.
