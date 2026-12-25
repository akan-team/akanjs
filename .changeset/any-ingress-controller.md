---
"akanjs": patch
---

The Helm chart in `infra/app` also serves an app through the Gateway API. Name the Gateway's HTTPS listener in `httpRoute.parentRefs`, and the chart renders an `HTTPRoute` with every host of the app beside the Ingress. Name its plain HTTP listener in `httpRoute.redirectRefs`, and a second one sends those requests on to HTTPS, as ingress-nginx does by itself. Once your DNS points at the Gateway, `ingress.enabled: false` takes the Ingress away.

A deployment that sets none of these values renders the manifests it rendered before. When you upgrade, look for `ingress.enabled: false` in your values files: it had no effect before and now removes the Ingress, so take the line out if that Ingress serves your app.

ingress-nginx was archived in March 2026 and gets no more security fixes. The Kubernetes page says how to use another controller.
