---
"akanjs": patch
---

The in-page agent learns which fields hold a form back. `submit<Model>` answered only that the form is not ready, unless a date was missing, so the agent guessed or pressed again. It now names every field that is empty or that the model refuses, with its path inside a list or a nested value: `Empty, or holding what the model refuses: title, stay.city.`
