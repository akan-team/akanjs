---
"akanjs": patch
---

`Select` takes the setter of a `useState` as it is: `onChange={setStatus}`. The typecheck refused it, with an error about `Dispatch<SetStateAction<…>>`, and the page had to write `onChange={(status) => setStatus(status)}`.

API-compatible: whatever fitted `onChange` before still fits.
