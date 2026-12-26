import { CliError } from "./log.ts";

const MAX_REDIRECTS = 10;

/**
 * The variable with the login for a host, as "<user>:<password>". It is named after the host, so that a plugin's
 * manifest can neither choose which secret is read nor send one anywhere else.
 */
const loginName = (host: string) =>
  `AKAN_NATIVE_LOGIN_${host
    .toUpperCase()
    .replaceAll("-", "__")
    .replace(/[^A-Z\d_]/g, "_")}`;

/** What to do about a host that keeps a file from whoever does not sign in. */
export const loginAdvice = (url: string) => {
  const { host } = new URL(url);
  return `put the login for ${host} into ${loginName(host)} as "<user>:<password>"`;
};

export const hasLogin = (url: string) => !!process.env[loginName(new URL(url).host)];

function loginFor(host: string): string | null {
  const name = loginName(host);
  const login = process.env[name]?.replace(/[\r\n]+$/, "");
  if (!login) return null;
  if (!login.includes(":")) throw new CliError(`${name} must hold "<user>:<password>"`);
  return `Basic ${Buffer.from(login).toString("base64")}`;
}

function refusal(url: string, at: string, isSignedIn: boolean): string {
  const { host, origin } = new URL(at);
  if (isSignedIn) return `${host} refuses the login in ${loginName(host)}`;
  if (origin !== new URL(url).origin) return `it leads to ${at}, which asks for a login`;
  return `${host} asks for a login; ${loginAdvice(url)}`;
}

/** Follows redirects one by one: fetch itself tells only where they ended, not of an http address on the way. */
export async function fetchHttps(url: string, fetcher: typeof fetch = fetch): Promise<Response> {
  let at = url;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!at.startsWith("https://"))
      throw new CliError(`${url} could not be read: ${at === url ? "it" : `it leads to ${at}, which`} is not https`);
    const { host, origin } = new URL(at);
    //? A repository often hands over to a file store, which must not see the login and refuses a request with one.
    const login = origin === new URL(url).origin ? loginFor(host) : null;
    const res = await fetcher(at, { redirect: "manual", ...(login ? { headers: { authorization: login } } : {}) });
    if (res.status === 401) throw new CliError(`${url} could not be read: ${refusal(url, at, !!login)}`);
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return res;
    at = new URL(next, at).href;
  }
  throw new CliError(`${url} could not be read: it leads from one address to the next without an end`);
}
