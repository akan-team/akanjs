import { CliError } from "./log.ts";

const MAX_REDIRECTS = 10;

/** Follows redirects one by one: fetch itself tells only where they ended, not of an http address on the way. */
export async function fetchHttps(url: string, fetcher: typeof fetch = fetch): Promise<Response> {
  let at = url;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!at.startsWith("https://"))
      throw new CliError(`${url} could not be read: ${at === url ? "it" : `it leads to ${at}, which`} is not https`);
    const res = await fetcher(at, { redirect: "manual" });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return res;
    at = new URL(next, at).href;
  }
  throw new CliError(`${url} could not be read: it leads from one address to the next without an end`);
}
