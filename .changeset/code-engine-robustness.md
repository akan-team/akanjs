---
"akanjs": minor
"@akanjs/code": minor
---

feat(code): one turn per prompt, cut-reply continuation, tool-call repair and a checked compaction summary

- A prompt is one `turn_start`/`turn_end` pair even when the engine retries, recovers from an overflow or continues.
- A reply cut by the output limit is continued up to twice, then the turn ends as `truncated`.
- Broken tool arguments get a one-line diagnosis instead of an echo of the raw text. A tool call written out as text is
  sent back once, then the turn ends with the new error kind `malformed_output`.
- After `--resume`, a call left without a result reads as "outcome unknown, check the actual state, not permission to
  run it again".
- Compaction asks for fixed sections, rejects a short or incomplete summary, retries, then falls back to a mechanical
  one. It keeps the first human message and recent ones verbatim. The conversation it replaced is written to
  `<session dir>/transcripts/<session id>/compaction-<n>.txt`, readable but not writable by the agent and never deleted
  by it.

`CodeAgentErrorKind` (`akanjs/common`) gains the member `malformed_output`. No upgrade step is needed; a host that
switches over every kind exhaustively adds a case for it.
