---
"akanjs": minor
---

`st.focus(name)` focuses a field inside the tap that calls it, so iOS opens the keyboard. A tap that only set store state for an effect to focus the field afterwards could leave the keys down, in Safari and in the native app. The name is the field's `data-akan-focus` or a model field's setter (`setTitleOnPost`). A store action calls the same function as `focusField(name)` from `akanjs/client`, before its first `await`. A field the tap has yet to draw gets the focus through a hidden stand-in that raises the keys during the tap and hands them over once the field appears, within `within` ms. No upgrade step is needed.
