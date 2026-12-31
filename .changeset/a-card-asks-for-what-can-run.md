---
"akanjs": patch
"use-agentic": patch
---

The in-page assistant asks for approval only of an action that can run. When it submitted a form that still lacked a value, the chat first asked "Run submitTask?", and only the person's Approve brought out that the form was not ready. A tool's `guard` is now asked before the card as well as after it, so the model reads the reason at once and fills in what is missing.
