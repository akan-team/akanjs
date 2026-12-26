---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A guard can ask for the caller's address by another proxy list than `AKAN_TRUSTED_PROXIES`

```ts
canPass(context: SignalContext) {
  return context.getClientIp({ proxies: "10.0.3.7" }) === "203.0.113.9";
}
```

`proxies` takes the words of `AKAN_TRUSTED_PROXIES`: addresses, CIDRs, `private`, `none` or `*`. It holds for that one
answer: the server's own list, `.with(Ip)` and `getClientIp()` stay as they are. `SignalContext.clientIpOf(req, {
proxies })` is the same for a request without a context.

- The answer is the same with one process and with replicas, for a request whose body is still arriving, for a socket's
  message, in an app an Akan host serves, and for a call a page makes to its own server while it is drawn, be it for a
  visitor or for an MCP client.
- The proxies you name must set or append `X-Forwarded-For`, never pass it on as the caller sent it.
- `null` means the address is not known, as for a call an in-page agent makes: refuse then.
- An empty list trusts loopback alone, not the private ranges an unset `AKAN_TRUSTED_PROXIES` means.

API-compatible: `SignalContext.getClientIp()` and `SignalContext.clientIpOf()` take an optional last argument, and the
type `ClientIpOption` is new, as are `TrustedProxy.clientAddressBy()` and `TrustedProxy.isLoopback()`. Nothing is
removed or changed.
