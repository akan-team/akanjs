export const toolbarGap = 8;

const toolbarHeight = 40;

export const toolbarTopOf = (selection: Pick<DOMRect, "top" | "bottom">, isTouch: boolean) => {
  //? iOS draws its own edit menu above a selection.
  if (isTouch) return selection.bottom + toolbarGap * 3;
  const above = selection.top - toolbarHeight - toolbarGap;
  return above >= toolbarGap ? above : selection.bottom + toolbarGap;
};
