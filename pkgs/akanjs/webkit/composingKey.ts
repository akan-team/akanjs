//? For Enter and Escape, which can end a composition: Safari has already ended it by their keydown, which only the
//? legacy key code still tells apart. An arrow or Tab is the input method's while `isComposing` alone: the one that ends
//? a Korean syllable is the person's own as well, and may come but once, after the composition and under that code.
export const isComposingKey = ({ isComposing, keyCode }: Pick<KeyboardEvent, "isComposing" | "keyCode">) =>
  isComposing || keyCode === 229;
