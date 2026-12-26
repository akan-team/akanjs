/** The fields somebody typed into, noted from the first load on: the file of the notices comes seconds after it. */
export const typedFields = new WeakSet<EventTarget>();
if (typeof document !== "undefined")
  document.addEventListener("input", ({ target }) => void (target && typedFields.add(target)), true);
