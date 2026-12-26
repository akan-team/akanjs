/** @internal */
export interface SharedText {
  text?: string;
  url?: string;
}

const LINK = /^https?:\/\/[^\s/?#]+\S*$/i;
const STARTS_A_LINK = /^https?:\/\//i;
const ENDS_A_SENTENCE = /[.,;:!"'>]$/;

export const isWebAddress = (text: string) => LINK.test(text);

/**
 * Apps share a page as its address, alone or after a title, in one text. Only a link nothing follows is told apart, so
 * a text about several links stays as it was written. test/vectors/shared-text.json holds the cases.
 *
 * @internal
 */
export const splitSharedText = (shared: string): SharedText => {
  const text = shared.trim();
  if (!text) return {};
  const words = text.split(/\s+/);
  const last = words[words.length - 1] ?? "";
  const links = words.filter((word) => STARTS_A_LINK.test(word)).length;
  if (links !== 1 || !LINK.test(last) || ENDS_A_SENTENCE.test(last)) return { text };
  const before = text.slice(0, text.length - last.length).trimEnd();
  return before ? { text: before, url: last } : { url: last };
};

export const takesType = (accepts: readonly string[], mime: string): boolean => {
  const type = (mime.split(";")[0] ?? "").trim().toLowerCase();
  return accepts.some((accept) => {
    const wanted = accept.toLowerCase();
    if (wanted === "*/*") return true;
    return wanted.endsWith("/*") ? type.startsWith(wanted.slice(0, -1)) : type === wanted;
  });
};
