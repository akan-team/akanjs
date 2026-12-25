export const toolbarGap = 8;

const toolbarHeight = 40;

export const toolbarTopOf = (selection: Pick<DOMRect, "top" | "bottom">, isTouch: boolean) => {
  //? iOS draws its own edit menu above a selection.
  if (isTouch) return selection.bottom + toolbarGap * 3;
  const above = selection.top - toolbarHeight - toolbarGap;
  return above >= toolbarGap ? above : selection.bottom + toolbarGap;
};

//? A Korean input method names the jamo, so the key's place stands for the letter there; on Dvorak the letter is elsewhere.
export const isLinkKey = ({
  key,
  code,
  metaKey,
  ctrlKey,
}: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey">) =>
  (metaKey || ctrlKey) && (/^[a-z]$/i.test(key) ? key.toLowerCase() === "k" : code === "KeyK");
