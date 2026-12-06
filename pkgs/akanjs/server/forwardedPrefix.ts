import { SignalContext } from "../signal/signalContext";

export class ForwardedPrefix {
  static readonly header = "x-forwarded-prefix";
  static readonly #shape = /^(\/[A-Za-z0-9._~-]+)+$/;

  //? Security: the prefix is written into the document's `<base>`, which decides where its scripts load from, so it is
  //? believed only from a hop whose forwarded headers count and only as plain path segments.
  static of(req: Request): string | null {
    const value = req.headers.get(ForwardedPrefix.header);
    if (!value || !ForwardedPrefix.#shape.test(value)) return null;
    if (value.split("/").some((segment) => segment === "." || segment === "..")) return null;
    return SignalContext.isTrustedHop(req) ? value : null;
  }
}
