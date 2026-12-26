import { createPrivateKey, generateKeyPairSync, randomInt } from "node:crypto";
import net from "node:net";
import { networkInterfaces } from "node:os";
import tls from "node:tls";
import { Logger } from "akanjs/common";

export interface OutboundCall {
  host: string;
  url: string | null;
  via: "fetch" | "socket";
  stubbed: boolean;
}
export type OutboundMatch = string | RegExp | ((url: URL) => boolean);
export type OutboundReply = (request: Request) => Response | Promise<Response>;

type SocketConnect = (...args: unknown[]) => net.Socket;

const backendUrlNames = ["AKAN_TEST_REDIS_URL", "AKAN_TEST_POSTGRES_URL", "AKAN_TEST_POOLER_URL"] as const;
const pemKeyPattern = /^-----BEGIN ((?:RSA |EC )?)PRIVATE KEY-----/;
const standInLetters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/**
 * A signal test's server runs on stand-ins for its secrets and reaches no host but its own, unless the run is
 * `akan test <target> --live`. A refused connection fails where it was made and is listed in `outboundCalls()`.
 * @internal
 */
export class SignalSandbox {
  static #isInstalled = false;
  static #calls: OutboundCall[] = [];
  static #stubs: { match: OutboundMatch; reply: OutboundReply }[] = [];
  static #standIns = new Map<string, string>();

  static isLive() {
    return process.env.AKAN_TEST_LIVE === "1";
  }

  static install() {
    if (SignalSandbox.#isInstalled || SignalSandbox.isLive()) return;
    SignalSandbox.#isInstalled = true;
    for (const [key, value] of Object.entries(process.env))
      if (value && Logger.isSecretKey(key)) process.env[key] = SignalSandbox.#standInOf(value);
    SignalSandbox.#guardFetch();
    SignalSandbox.#guardSocket(net as unknown as Record<string, SocketConnect>, "connect");
    SignalSandbox.#guardSocket(net as unknown as Record<string, SocketConnect>, "createConnection");
    SignalSandbox.#guardSocket(tls as unknown as Record<string, SocketConnect>, "connect");
  }

  static envOf<T>(value: T): T {
    if (SignalSandbox.isLive()) return value;
    return SignalSandbox.#swap(value, false) as T;
  }

  static calls(): readonly OutboundCall[] {
    return SignalSandbox.#calls;
  }

  static forgetCalls() {
    SignalSandbox.#calls = [];
  }

  /** Lists a request about to leave, and answers it where a stub does. */
  static async replyOf(request: Request) {
    const url = new URL(request.url);
    const stub = SignalSandbox.#stubs.findLast(({ match }) => SignalSandbox.#matches(match, url));
    SignalSandbox.#calls.push({ host: url.host, url: url.href, via: "fetch", stubbed: !!stub });
    return stub ? await stub.reply(request) : null;
  }

  static stub(match: OutboundMatch, reply: OutboundReply) {
    const entry = { match, reply };
    SignalSandbox.#stubs.push(entry);
    return () => {
      SignalSandbox.#stubs = SignalSandbox.#stubs.filter((stub) => stub !== entry);
    };
  }

  static #swap(value: unknown, isUnderSecret: boolean): unknown {
    if (typeof value === "string") {
      if (isUnderSecret && value.trim()) return SignalSandbox.#standInOf(value);
      return SignalSandbox.#credentialUrlOf(value) ?? value;
    }
    if (Array.isArray(value)) return value.map((item) => SignalSandbox.#swap(item, isUnderSecret));
    if (!value || typeof value !== "object") return value;
    const proto = Object.getPrototypeOf(value) as unknown;
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        SignalSandbox.#swap(child, isUnderSecret || Logger.isSecretKey(key)),
      ]),
    );
  }

  static #credentialUrlOf(value: string) {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return null;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    const secretParams = [...url.searchParams.keys()].filter((name) => Logger.isSecretKey(name));
    if (!url.password && !secretParams.length) return null;
    if (url.password) url.password = SignalSandbox.#standInOf(url.password);
    for (const name of secretParams)
      url.searchParams.set(name, SignalSandbox.#standInOf(url.searchParams.get(name) ?? ""));
    return url.toString();
  }

  //* One stand-in per value, so a secret two options share stays equal; a private key becomes a fresh key of its kind,
  //* since a client may parse it at boot.
  static #standInOf(value: string) {
    const known = SignalSandbox.#standIns.get(value);
    if (known) return known;
    const standIn = SignalSandbox.#keyStandInOf(value) ?? SignalSandbox.#randomOf(Math.max(value.length, 16));
    SignalSandbox.#standIns.set(value, standIn);
    return standIn;
  }

  static #keyStandInOf(value: string) {
    const label = pemKeyPattern.exec(value.replace(/\\n/g, "\n").trim())?.[1];
    if (label === undefined) return null;
    try {
      const key = createPrivateKey(value.replace(/\\n/g, "\n"));
      const type = label === "RSA " ? "pkcs1" : label === "EC " ? "sec1" : "pkcs8";
      if (key.asymmetricKeyType === "ec") {
        const namedCurve = key.asymmetricKeyDetails?.namedCurve ?? "prime256v1";
        return generateKeyPairSync("ec", { namedCurve }).privateKey.export({ type, format: "pem" }).toString();
      }
      if (key.asymmetricKeyType === "rsa") {
        const modulusLength = key.asymmetricKeyDetails?.modulusLength ?? 2048;
        return generateKeyPairSync("rsa", { modulusLength }).privateKey.export({ type, format: "pem" }).toString();
      }
      if (key.asymmetricKeyType === "ed25519")
        return generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    } catch {
      return null;
    }
    return null;
  }

  static #randomOf(length: number) {
    return Array.from({ length }, () => standInLetters[randomInt(standInLetters.length)]).join("");
  }

  static #isAllowedHost(host: string) {
    const name = host.replace(/^\[|\]$/g, "").toLowerCase();
    if (!name || name === "localhost" || name.endsWith(".localhost") || name === "::1" || name === "0.0.0.0")
      return true;
    if (/^127\.\d+\.\d+\.\d+$/.test(name) || SignalSandbox.#isOwnAddress(name)) return true;
    return backendUrlNames.some((envName) => {
      const backend = process.env[envName];
      if (!backend) return false;
      try {
        return new URL(backend).hostname.toLowerCase() === name;
      } catch {
        return false;
      }
    });
  }

  static #isOwnAddress(name: string) {
    const address = name.replace(/%.*$/, "");
    return Object.values(networkInterfaces()).some((entries) =>
      entries?.some((entry) => entry.address.toLowerCase() === address),
    );
  }

  static #refusalOf(host: string, via: OutboundCall["via"]) {
    return new Error(
      `The signal test sandbox refused a connection to ${host} (${via}). Stub it with stubOutbound() from akanjs/test, or run akan test <target> --live.`,
    );
  }

  static #guardFetch() {
    const original = globalThis.fetch;
    const guarded = async (input: string | URL | Request, init?: RequestInit) => {
      const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      let url: URL;
      try {
        url = new URL(href);
      } catch {
        return await original(input, init);
      }
      if ((init as { unix?: string } | undefined)?.unix || SignalSandbox.#isAllowedHost(url.hostname))
        return await original(input, init);
      const reply = await SignalSandbox.replyOf(new Request(input, init));
      if (reply) return reply;
      throw SignalSandbox.#refusalOf(url.host, "fetch");
    };
    globalThis.fetch = Object.assign(guarded, original);
  }

  static #matches(match: OutboundMatch, url: URL) {
    if (typeof match === "function") return match(url);
    if (match instanceof RegExp) return match.test(url.href);
    return url.host === match || url.hostname === match || url.href.startsWith(match);
  }

  static #guardSocket(module: Record<string, SocketConnect>, key: string) {
    const original = module[key];
    if (typeof original !== "function") return;
    module[key] = function (this: unknown, ...args: unknown[]) {
      const host = SignalSandbox.#socketHostOf(args);
      if (host === null || SignalSandbox.#isAllowedHost(host)) return original.apply(this, args);
      SignalSandbox.#calls.push({ host, url: null, via: "socket", stubbed: false });
      const socket = new net.Socket();
      process.nextTick(() => socket.destroy(SignalSandbox.#refusalOf(host, "socket")));
      return socket;
    };
  }

  //? null for a unix socket path, or a TLS upgrade of a socket already opened, which net.connect checked.
  static #socketHostOf([first, second]: unknown[]): string | null {
    if (first && typeof first === "object") {
      const option = first as { host?: string; path?: string; socket?: unknown };
      if (option.path || option.socket) return null;
      return option.host ?? "localhost";
    }
    if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first)))
      return typeof second === "string" ? second : "localhost";
    return null;
  }
}

export const outboundCalls = () => SignalSandbox.calls();
export const stubOutbound = (match: OutboundMatch, reply: OutboundReply) => SignalSandbox.stub(match, reply);
