import { LineReturn } from "akanjs/common";

//* Long enough for the file over a slow line; a silent one fails no request.
const limitMs = 60_000;
const asking = new WeakMap<HTMLLinkElement, LineReturn>();

const isOwnSheet = (target: unknown): target is HTMLLinkElement =>
  target instanceof HTMLLinkElement &&
  target.relList.contains("stylesheet") &&
  target.href.startsWith(`${window.location.origin}/`) &&
  target.href.includes("/_akan/");

//? Chromium gives a sheet that did not arrive whole no rules, and WebKit refuses to read them.
const isEmpty = ({ sheet }: HTMLLinkElement): boolean => {
  try {
    return !sheet?.cssRules.length;
  } catch {
    return true;
  }
};

const askAgain = (link: HTMLLinkElement): void => {
  const again = asking.get(link);
  if (again) return again.owe();
  const line = new LineReturn(() => void ask());
  const ask = async () => {
    //? WebKit answers a link for a file that failed with that failure, until the address is read as something else.
    const isServed = await fetch(link.href, { signal: AbortSignal.timeout(limitMs) })
      .then(async (answer) => answer.ok && !!(await answer.arrayBuffer()))
      .catch(() => false);
    if (!link.isConnected) return;
    //? Put in anew where it is: the same address is not asked for twice, and React and the nonce keep their element.
    if (isServed) link.after(link);
    else line.owe();
  };
  asking.set(link, line);
  link.addEventListener("load", () => line.settle());
  line.owe();
};

/** Called once, as the page's first script loads: a stylesheet of the build that failed is asked for until it is there. */
export const watchStylesheets = (): void => {
  document.addEventListener("error", ({ target }) => isOwnSheet(target) && askAgain(target), true);
  //? One that failed before this ran told nobody. Only once the document has loaded is an empty one not on its way.
  const look = () => {
    for (const link of document.querySelectorAll("link"))
      if (isOwnSheet(link) && !asking.has(link) && isEmpty(link)) askAgain(link);
  };
  if (document.readyState === "complete") look();
  else window.addEventListener("load", look, { once: true });
};
