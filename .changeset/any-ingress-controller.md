---
"akanjs": patch
---

The Helm chart in `infra/app` also serves an app through the Gateway API. Name the Gateway in `httpRoute.parentRefs`, and the chart renders an `HTTPRoute` with every host of the app beside the Ingress. Once your DNS points at the Gateway, `ingress.enabled: false` takes the Ingress away.

A deployment that sets neither value renders the manifests it rendered before.

ingress-nginx was archived in March 2026 and gets no more security fixes. The Kubernetes page says how to use another controller.
