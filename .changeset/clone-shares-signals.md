---
"akanjs": patch
---

`fetch.clone()` no longer registers every signal with the process again. A server that clones a client per call spent
that work once per clone, and once more in every other client asked for a name it does not know, such as the `then` an
`await` looks for. A clone now takes what its source holds.
