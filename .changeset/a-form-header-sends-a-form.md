---
"akanjs": patch
---

`HttpClient.post(url, record, { headers: { "Content-Type": "application/x-www-form-urlencoded" } })` sends the record as a
form. It sent JSON under that header, which a sign-in or a payment service refused as an empty request. A list is sent as
the key repeated, and a `null` or `undefined` value is left out.
