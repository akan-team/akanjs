const filledIn = "input:not([type=radio], [type=file], [type=hidden]), textarea";

const isTick = (field: Element): field is HTMLInputElement =>
  field instanceof HTMLInputElement && field.type === "checkbox";

//* What stands in a field and reached no form: filled in before the page took it over, or by the browser itself.
export const tellTyped = (box: Element | null) => {
  for (const field of box?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(filledIn) ?? []) {
    const isTold = isTick(field)
      ? field.checked === field.defaultChecked
      : !field.value || field.value === field.defaultValue;
    if (isTold) continue;
    //? React tells of a value only when it differs from the last it saw. That memory is emptied, not the field: a write
    //? to the field would break off the Korean syllable being typed.
    const seen = Reflect.get(field, "_valueTracker") as { setValue: (value: string) => void } | undefined;
    seen?.setValue(isTick(field) ? String(!field.checked) : "");
    //? A plain event, not a `MouseEvent`: that one would turn the tick over again.
    field.dispatchEvent(new Event(isTick(field) ? "click" : "input", { bubbles: true }));
  }
};
