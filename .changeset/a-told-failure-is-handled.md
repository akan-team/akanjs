---
"akanjs": patch
---

A store action that failed with an `Err` showed its toast, and then, when an event handler had awaited it
(`await st.do.signin(); close();`), was thrown again as an uncaught error of the page: the handler's own promise rejects
and nobody holds it. The browser console, the page's error reports and the dev server log each counted a failure the
user had already been told of. Such a failure now ends there. An action that is awaited still rejects, so the lines
after it do not run and a `catch` still gets it, and a bug in an action (an error that is no `Err`) is reported as before.
An app's own reporter hears nothing of it when it is added after the page's first script, which is where an app's code
runs.
