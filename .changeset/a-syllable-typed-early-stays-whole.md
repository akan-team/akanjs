---
"akanjs": patch
---

**Korean or Japanese typed while a part of a page comes alive is no longer doubled.** The page wrote its own empty value over the field the moment that part listened, which ended the syllable, and the input method typed it once more: `ㅎ한글` for 한글. It happened in `Field.Phone`, and in `Field.Text` and `Field.TextArea` with an `onChange` written inline. What a person typed now stays in its field until the page has it, in a plain `<input>` or `<textarea>` too. A `<textarea>` that held a text already lost every letter typed into it where its part still waited for something further down.

More things done before a page listened now arrive as they were meant:

- A name typed, the save button pressed and the name typed on: the save went out without the name.
- A save pressed right after a part came alive went out without what had been typed or switched on there a moment before.
- A slider, a date, a number or a select changed once more right after its part came alive went back to the value from before.
- A box ticked and unticked before the page listened ended up ticked where its handler toggles, and a form that was reset got its text back.
- On a page that was reloaded, or come back to, while a picture was still loading, a checkbox or a select changed by the person was told to `onChange` a second time.
