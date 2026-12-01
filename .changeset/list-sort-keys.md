---
"akanjs": minor
---

feat(signal): a list's `sort` argument names the keys it takes, for MCP clients and agents too

A slice list's `sort` argument was published as a bare string described as "sort", and a key the model's filter lacks
was refused as `Unknown sort key for <model>: <key>` without saying which keys exist, so an agent guessing
`-updatedAt` guessed again. Now:

- the serialized slice carries its model's sort keys (`SerializedSlice.sortKeys`), and every list endpoint built from
  it gives `sort` those keys as `oneOf`. The MCP tool schema, OpenAPI and the API explorer show them as an enum;
- the `sort` argument's description pairs each key with its `.sort()` dictionary text, e.g.
  `latest (Latest), oldest (Oldest), relevance (Best text-search match first), recent (…)`. A slice with no
  arguments of its own now gets the `skip`, `limit` and `sort` entries too;
- the refusal ends with `Sort by one of: latest, oldest, relevance, …`.

A slice's own description is left as the app wrote it.

Upgrade: `FetchClient.paginationArgs` is now a function, `FetchClient.paginationArgs(sortKeys?)`, which returns the
same three arguments with the keys on `sort`. No app code changes otherwise.
