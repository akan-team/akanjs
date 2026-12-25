---
"akanjs": patch
---

What a person does on a part of a page that comes to life late is kept as it was meant.

- Text typed into such a part stays. React drew the part's empty state over the field as it took it over, and the text
  was gone.
- A press waiting for its part is dropped once a later press is answered. It could run after the person had gone on to
  something else, or count twice when the same button was pressed again just as it came to life.
- Two early presses on one focusable row (`tabIndex={0}`) are one press, whichever part of the row they hit.
