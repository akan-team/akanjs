---
"akanjs": patch
---

Every limit that counts a caller's address counts an IPv6 one by its network (/64), as rooms already did. One network
holds more addresses than anyone can use up, and each of them had a fresh budget: an endpoint's `rateLimit`, the MCP
router's, wrong devtools, ops and status secrets, and in `libs/shared` sign-in misses and OAuth client registrations.
An IPv4 address counts as before.
