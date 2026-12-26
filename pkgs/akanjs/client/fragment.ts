/** What a person does to scroll a page, before the page has moved. */
export const personScrollEvents = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/** The id a location's `#fragment` names, whether the browser wrote it encoded or not. */
export const fragmentIdOf = (hash: string): string => {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};
