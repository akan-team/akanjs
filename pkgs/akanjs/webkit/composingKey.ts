//? For Enter and Escape, which can end a composition: Safari has already ended it by their keydown, which only the
//? legacy key code still tells apart. An arrow or Tab is the input method's while `isComposing` alone: the one that ends
//? a Korean syllable also moves on, and Safari sends it once, after the composition, under that same code.
export const isComposingKey = ({ isComposing, keyCode }: Pick<KeyboardEvent, "isComposing" | "keyCode">) =>
  isComposing || keyCode === 229;
