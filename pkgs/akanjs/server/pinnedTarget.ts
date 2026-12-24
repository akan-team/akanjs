export interface ResolvedAddress {
  address: string;
  family?: number;
}

export interface PinnedFetchTarget {
  url: URL;
  headers: Record<string, string>;
  tls?: { serverName: string };
}

//* Security: a fetch by name resolves it again, so a name that answers a public address to the check can answer a
//* private one to the connection. This connects to an address that was checked.
export class PinnedTarget {
  static of(url: URL, addresses: ResolvedAddress[]): PinnedFetchTarget {
    return PinnedTarget.perFamily(url, addresses)[0] ?? { url, headers: {} };
  }

  /** IPv4 first, then IPv6 for a host with no IPv4 route; `url` as it is when there is no address to pin. */
  static perFamily(url: URL, addresses: ResolvedAddress[]): PinnedFetchTarget[] {
    if (PinnedTarget.#hasEgressProxy(url)) return [{ url, headers: {} }];
    const isIpv6 = ({ address }: ResolvedAddress) => address.includes(":");
    const picked = [addresses.find((address) => !isIpv6(address)), addresses.find(isIpv6)];
    const targets = picked.flatMap((address) => (address ? [PinnedTarget.#at(url, address.address)] : []));
    return targets.length ? targets : [{ url, headers: {} }];
  }

  //? An egress proxy resolves the name itself and may admit it by name alone.
  static #hasEgressProxy(url: URL): boolean {
    const name = `${url.protocol.slice(0, -1)}_proxy`;
    return !!(process.env[name] || process.env[name.toUpperCase()]);
  }

  static #at(url: URL, address: string): PinnedFetchTarget {
    const target = new URL(url.href);
    target.hostname = address.includes(":") ? `[${address}]` : address;
    //? With the address in the url, `serverName` is what Bun sends as SNI and checks the certificate against.
    const tls = url.protocol === "https:" ? { tls: { serverName: url.hostname } } : {};
    return { url: target, headers: { host: url.host }, ...tls };
  }
}
