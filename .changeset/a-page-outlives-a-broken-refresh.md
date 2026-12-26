---
"akanjs": patch
"@akanjs/devkit": patch
---

In a phone app, and on a web page served as CSR, a page on screen stays there when it is read again and that breaks: the
server answers a 5xx, or the page's `render` throws. What was typed, the scroll and the open parts are kept, the error is
reported as before, and the page asks again by itself after a growing wait, when the device is back online and when the
app is shown. Until now the failed notice took the page's place and everything typed was lost, though a page rendered on
the server already stayed. A `Load.Stream` part that breaks alone still shows its notice in its own place.

The failure still takes the page's place where it says something about the page or the person: an `Err` of the app with a
4xx status (a record that is gone, a refusal), a guard that broke, another account or another server than the page was
drawn for. A page that was never drawn shows its error too.

With `option.setClientReport` on, a phone or desktop app now also sends `setErrorReporter` the errors its page caught: the
`render` of a page that threw, whether the page stayed or its failure is shown, and what a component threw. It sent only
those nothing had caught.

Under `akan start`, saving server code now also reaches a page opened as CSR: it asks for its data again once the server
is back, and keeps its state. When the saved code throws, the page stays, and the red box says why until a save mends it.
