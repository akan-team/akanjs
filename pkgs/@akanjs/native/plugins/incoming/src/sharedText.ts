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

const trimmed = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/**
 * What a browser's share says in words.
 *
 * @internal
 */
export const sharedWords = (shared: { title?: unknown; text?: unknown; url?: unknown }) => {
  const [title, text, address] = [trimmed(shared.title), trimmed(shared.text), trimmed(shared.url)];
  //? Chrome on Android hands a shared address over as `text`, and leaves `url` empty.
  const words =
    address && isWebAddress(address)
      ? { text, url: address }
      : splitSharedText([text, address].filter((part) => part !== undefined).join("\n"));
  return {
    ...(title ? { title } : {}),
    ...(words.text ? { text: words.text } : {}),
    ...(words.url ? { url: words.url } : {}),
  };
};

export const takesType = (accepts: readonly string[], mime: string): boolean => {
  const type = (mime.split(";")[0] ?? "").trim().toLowerCase();
  return accepts.some((accept) => {
    const wanted = accept.toLowerCase();
    if (wanted === "*/*") return true;
    return wanted.endsWith("/*") ? type.startsWith(wanted.slice(0, -1)) : type === wanted;
  });
};
