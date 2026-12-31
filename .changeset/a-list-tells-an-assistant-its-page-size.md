---
"akanjs": patch
---

An assistant that lists through `/mcp` or `agentService.loop` is told how many rows it gets. A generated list answers with 20 rows when `limit` is left out and 500 at most, and its two arguments were described as "skip" and "limit" alone, so an assistant in a shop of 5,000 orders took the first 20 for all of them. `limit` now names both numbers and says to read on with `skip`, in English and in Korean.
