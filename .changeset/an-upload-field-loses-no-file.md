---
"akanjs": patch
---

In `libs/shared` and `libs/util`, an upload field keeps every file and says what happens to it.

- `Field.Imgs` and `Field.Files` with an `onChange` of your own put an uploaded file into the list as it is when the
  answer lands. They used the list from the moment of the pick, so of two picks in a row one was lost, and a file taken
  out during an upload came back. `Field.Img` and `Field.File` keep the newest pick. A field with the generated setter
  did this already.
- `maxlength` counts the files still on their way. In a field with the generated setter two quick picks went past it.
- An upload that fails shows why. With an `onChange` of your own it failed without a word. A photo to be cut is back in
  the cutter, so it need not be taken again.
- The field shows that a pick is on its way. It looked idle until the server had the whole file.
- A file whose upload the server gave up on is shown as failed, with a button to take it out. A picture looked like an
  empty field, and the form saved it. A failed picture of `Field.Imgs` no longer opens the picker, which would add
  another one.
- On a phone a long file name in `Field.Files` is cut, and the button that takes the file out is on the screen.
