---
"akanjs": minor
---

`useMergedRef(...refs)` and `mergeRefs(...refs)` from `akanjs/webkit` hand one element to several refs (object refs, callback refs, and callback refs returning a cleanup), so `useElementSize`'s ref and another hook's ref can sit on the same element. These only add declarations; no upgrade step is needed.
