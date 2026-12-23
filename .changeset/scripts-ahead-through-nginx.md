---
"akanjs": patch
---

Behind nginx, a page's scripts and stylesheets are no longer held up by its pictures. With `proxy_buffering off`, the
default of the nginx Kubernetes ingress, nginx passes each file on a few KB at a time, so a large script waited while
pictures asked for after it went through, and the page was live later. Akan now sends `X-Accel-Buffering: yes` with
scripts and stylesheets, which has nginx read those files whole. Pages and event streams are streamed as before. An
nginx with `proxy_ignore_headers X-Accel-Buffering` is unaffected.
