---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A client generated from `/openapi.json` reaches the server and sends what it takes. The document left the API prefix out,
so every call was a 404; asked for a whole record where the server takes an id; described the `args` of a root list so
that a client sent a filter the server ignored; and said a `Binary` answer was bytes where it is base64 text.

- The document names the address it was read at, `https://myapp.com/api`, under the rules for a trusted proxy and with
  the path one mounts the app under. Where the request does not settle that address it is `./api`, relative to the
  document. A client you gave the base URL by hand keeps working: the paths are the same.
- An `Any` argument of a query, and a list, an object or bytes beside a file, is a string of JSON text. A client
  generated anew takes `JSON.stringify(value)` there.
- An answer no longer names `hidden` and `secret` fields. A model that a request and an answer describe differently is
  there twice, the request's as `<Name>Request`.

`crossSite: true` lets one mutation take a form from another site's page, also when the browser names no origin, as some
payment pages do on the way back. No cookie reaches such an endpoint, so check a signature in the form. Before, the only
way was `setCrossSite({ enabled: false })` for the whole app: drop that line if this was its reason.

New in the docs: a webhook handler that checks the signature, handles each event once and works in a queue.

A model with a required resolve field, `resolve(Int)` as the docs show it, can be created. Every create of one answered
500 "Missing required field", since a write asked for the field that only answers compute.

An OpenTelemetry collector that answers 503 with `Retry-After: 0` is no longer asked again without a pause. The larger of
its wait and the exporter's own holds, and `OTEL_EXPORTER_OTLP_COMPRESSION`, which is not applied, is warned about.

API-compatible: `crossSite`, `rootServers` and the schema options are new and optional; code that calls
`createOpenApiDocument` or declares an endpoint compiles as before.
