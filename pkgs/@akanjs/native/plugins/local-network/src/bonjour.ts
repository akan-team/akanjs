// Looking for services with macOS's own Bonjour (dns_sd.h in libSystem), for the desktop module.

import { dlopen, FFIType, JSCallback, type Pointer, ptr, toArrayBuffer } from "bun:ffi";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { LocalService } from "./index.ts";

const { ptr: pointer, cstring, u32, i32, u16, void: nothing } = FFIType;

let library: ReturnType<typeof open> | undefined;
const open = () =>
  dlopen("/usr/lib/libSystem.B.dylib", {
    DNSServiceBrowse: { args: [pointer, u32, u32, cstring, cstring, FFIType.function, pointer], returns: i32 },
    DNSServiceResolve: {
      args: [pointer, u32, u32, cstring, cstring, cstring, FFIType.function, pointer],
      returns: i32,
    },
    DNSServiceGetAddrInfo: { args: [pointer, u32, u32, u32, cstring, FFIType.function, pointer], returns: i32 },
    DNSServiceProcessResult: { args: [pointer], returns: i32 },
    DNSServiceRefSockFD: { args: [pointer], returns: i32 },
    DNSServiceRefDeallocate: { args: [pointer], returns: nothing },
    poll: { args: [pointer, u32, i32], returns: i32 },
  }).symbols;
const dns = () => (library ??= open());

const FLAG_ADD = 2;
const IPV4_AND_IPV6 = 3;
const POLICY_DENIED = -65570;
const AF_INET = 2;
const LOOK_EVERY_MS = 200;
const TRY_AGAIN_MS = 5_000;

const text = (value: string) => Buffer.from(`${value}\0`);
//? Bonjour looks a name up by its bytes, and an older device's may be no UTF-8: decoded and written again, it is another.
const bytesAt = (at: Pointer) => Buffer.concat([new Uint8Array(toArrayBuffer(at)), Buffer.alloc(1)]);
const nameOf = (bytes: Buffer) => bytes.toString("utf8", 0, bytes.length - 1);

/** One running dns_sd call: its answers come from `read`, called while its socket holds some. */
class Call {
  readonly #ref: Pointer;
  readonly #callback: JSCallback;
  readonly #polled: Int32Array;
  #reading = false;
  #closed = false;

  constructor(callback: JSCallback, start: (ref: Pointer, callback: Pointer) => number) {
    this.#callback = callback;
    const out = new BigUint64Array(1);
    const error = callback.ptr ? start(ptr(out), callback.ptr) : -1;
    if (error !== 0) {
      callback.close();
      throw new AkanNativeError(
        error === POLICY_DENIED ? "PERMISSION_DENIED" : "INTERNAL",
        `Bonjour refused the call (${error})`,
      );
    }
    this.#ref = Number(out[0]) as Pointer;
    // struct pollfd { int fd; short events, revents; } with POLLIN.
    this.#polled = new Int32Array([dns().DNSServiceRefSockFD(this.#ref), 1]);
  }

  read(): void {
    while (!this.#closed) {
      this.#polled[1] = 1;
      if (dns().poll(ptr(this.#polled), 1, 0) <= 0) return;
      this.#reading = true;
      const error = dns().DNSServiceProcessResult(this.#ref);
      this.#reading = false;
      if (this.#closed) this.#free();
      if (error !== 0) throw new AkanNativeError("INTERNAL", `Bonjour stopped answering (${error})`);
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    if (!this.#reading) this.#free();
  }

  #free() {
    dns().DNSServiceRefDeallocate(this.#ref);
    this.#callback.close();
  }
}

/** "key=value" strings, each after a byte with its length; a key without "=" is a flag, whose value is "". */
export const parseTxt = (bytes: Uint8Array): Record<string, string> => {
  const txt: Record<string, string> = {};
  for (let at = 0; at < bytes.length; at += 1 + (bytes[at] ?? 0)) {
    const entry = new TextDecoder().decode(bytes.subarray(at + 1, at + 1 + (bytes[at] ?? 0)));
    const equals = entry.indexOf("=");
    const key = equals < 0 ? entry : entry.slice(0, equals);
    if (key && !(key in txt)) txt[key] = equals < 0 ? "" : entry.slice(equals + 1);
  }
  return txt;
};

/** A sockaddr_in or sockaddr_in6, whose first byte is its length and second its family. */
export const parseAddress = (sockaddr: Uint8Array): string => {
  if (sockaddr[1] === AF_INET) return sockaddr.subarray(4, 8).join(".");
  const words = Array.from({ length: 8 }, (_, i) =>
    (((sockaddr[8 + i * 2] ?? 0) << 8) | (sockaddr[9 + i * 2] ?? 0)).toString(16),
  );
  return new URL(`http://[${words.join(":")}]`).hostname.slice(1, -1);
};

/** Where one service is, kept up to date by Bonjour until `close`. */
class Lookup {
  readonly #resolving: Call;
  #asking: Call | null = null;
  #host: Buffer = Buffer.alloc(1);
  #port = 0;
  #addresses = new Set<string>();
  #txt: Record<string, string> = {};

  constructor(
    readonly name: Buffer,
    readonly type: string,
    domain: Buffer,
    index: number,
    readonly onChange: () => void,
  ) {
    const callback = new JSCallback(
      (_ref, _flags, _index, error, _full, host, port, length, record) => {
        if (error !== 0) return;
        this.#port = ((port & 0xff) << 8) | (port >> 8);
        this.#txt = length ? parseTxt(new Uint8Array(toArrayBuffer(record, 0, length).slice(0))) : {};
        this.#ask(bytesAt(host), index);
        this.onChange();
      },
      { args: [pointer, u32, u32, i32, pointer, pointer, u16, u16, pointer, pointer], returns: nothing },
    );
    this.#resolving = new Call(callback, (ref, fn) =>
      dns().DNSServiceResolve(ref, 0, index, name, text(type), domain, fn, null),
    );
  }

  /** null until an address is known. */
  get service(): LocalService | null {
    if (!this.#addresses.size) return null;
    const addresses = [...this.#addresses].sort((a, b) => Number(a.includes(":")) - Number(b.includes(":")));
    const host = nameOf(this.#host).replace(/\.$/, "");
    return { name: nameOf(this.name), type: this.type, host, port: this.#port, addresses, txt: this.#txt };
  }

  read(): void {
    this.#resolving.read();
    this.#asking?.read();
  }

  close(): void {
    this.#resolving.close();
    this.#asking?.close();
  }

  #ask(host: Buffer, index: number) {
    if (host.equals(this.#host)) return;
    this.#host = host;
    this.#addresses.clear();
    this.#asking?.close();
    const callback = new JSCallback(
      (_ref, flags, _index, error, _host, sockaddr) => {
        if (error !== 0 || !sockaddr) return;
        const length = new Uint8Array(toArrayBuffer(sockaddr, 0, 1))[0] ?? 0;
        const address = parseAddress(new Uint8Array(toArrayBuffer(sockaddr, 0, length).slice(0)));
        if (flags & FLAG_ADD) this.#addresses.add(address);
        else this.#addresses.delete(address);
        this.onChange();
      },
      { args: [pointer, u32, u32, i32, cstring, pointer, u32, pointer], returns: nothing },
    );
    this.#asking = new Call(callback, (ref, fn) =>
      dns().DNSServiceGetAddrInfo(ref, 0, index, IPV4_AND_IPV6, host, fn, null),
    );
  }
}

export interface DiscoveryEvents {
  onServices: (services: LocalService[]) => void;
  onError: (error: AkanNativeError) => void;
}

/** Looks for `type` until the returned function is called. `index`: the network interface, 0 for all. */
export function browse(type: string, { onServices, onError }: DiscoveryEvents, index = 0): () => void {
  const lookups = new Map<string, Lookup>();
  let browsing: Call | null = null;
  let changed = false;
  let denied = false;
  let retryAt = 0;

  const close = () => {
    browsing?.close();
    browsing = null;
    for (const lookup of lookups.values()) lookup.close();
    lookups.clear();
  };
  const start = () => {
    const callback = new JSCallback(
      (_ref, flags, found, error, name, _type, domain) => {
        if (error !== 0) {
          retryAt = Date.now() + TRY_AGAIN_MS;
          if (error !== POLICY_DENIED)
            onError(new AkanNativeError("INTERNAL", `looking for ${type} failed (${error})`));
          else if (!denied) onError(new AkanNativeError("PERMISSION_DENIED", "local network access was denied"));
          denied = error === POLICY_DENIED;
          return;
        }
        denied = false;
        const bytes = bytesAt(name);
        const key = `${found} ${bytes.toString("latin1")}`;
        lookups.get(key)?.close();
        lookups.delete(key);
        if (flags & FLAG_ADD) lookups.set(key, new Lookup(bytes, type, bytesAt(domain), found, () => (changed = true)));
        else changed = true;
      },
      { args: [pointer, u32, u32, i32, pointer, pointer, pointer, pointer], returns: nothing },
    );
    browsing = new Call(callback, (ref, fn) =>
      dns().DNSServiceBrowse(ref, 0, index, text(type), text("local."), fn, null),
    );
  };
  /** A computer on two networks sees a device once on each. */
  const list = () => {
    const byName = new Map<string, LocalService>();
    for (const { service } of lookups.values()) {
      if (!service) continue;
      const same = byName.get(service.name);
      byName.set(
        service.name,
        same ? { ...same, addresses: [...new Set([...same.addresses, ...service.addresses])] } : service,
      );
    }
    return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  };

  start();
  const timer = setInterval(() => {
    try {
      if (!browsing && Date.now() >= retryAt) start();
      browsing?.read();
      for (const lookup of [...lookups.values()]) lookup.read();
    } catch (error) {
      retryAt = Date.now() + TRY_AGAIN_MS;
      onError(error as AkanNativeError);
    }
    if (retryAt > Date.now() && browsing) {
      changed ||= lookups.size > 0;
      close();
    }
    if (changed) onServices(list());
    changed = false;
  }, LOOK_EVERY_MS);
  return () => {
    clearInterval(timer);
    close();
  };
}
