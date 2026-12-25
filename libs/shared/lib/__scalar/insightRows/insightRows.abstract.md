# insightRows Abstract
Carries the answer of one read-only insight query.

## Rules
- The rows have the shape of the query, not of a model, so they are `Any` and their columns differ per call.
- When truncated is true the answer was cut. A reader must not take it for the whole, and a screen says so.
- No `hidden` or `secret` field of any model is in here: `InsightQuery` stops `_doc` at the border. This scalar does not check
  it again.
