export class HostedAppFrame {
  static readonly #source = /^(?:'self'|[\w*][\w*.+\-:/[\]%~]*)$/;
  static readonly #policy = "content-security-policy";
  static readonly #frameOptions = "x-frame-options";

  //? Security: a source is written into the policy as it stands, so one holding `;` or `,` would add directives to it.
  static fits(ancestors: string[]): boolean {
    return ancestors.every((source) => HostedAppFrame.#source.test(source));
  }

  static admit(headers: Headers, ancestors: string[] | undefined) {
    if (!ancestors?.length) return;
    for (const name of [HostedAppFrame.#policy, `${HostedAppFrame.#policy}-report-only`]) {
      const written = headers.get(name);
      if (written) headers.set(name, HostedAppFrame.#widened(written, ancestors));
    }
    const enforced = HostedAppFrame.#policiesOf(headers.get(HostedAppFrame.#policy));
    if (!enforced.some((policy) => HostedAppFrame.#sourcesOf(policy) !== null)) {
      //? Security: an app with its policy off is held by `X-Frame-Options` alone, and taking only that off would let
      //? every site frame the page. `DENY` is the app's own refusal, and a page with neither was never held.
      if (headers.get(HostedAppFrame.#frameOptions)?.trim().toLowerCase() !== "sameorigin") return;
      headers.append(HostedAppFrame.#policy, `frame-ancestors ${["'self'", ...ancestors].join(" ")}`);
    }
    headers.delete(HostedAppFrame.#frameOptions);
  }

  static #widened(written: string, ancestors: string[]): string {
    return HostedAppFrame.#policiesOf(written)
      .map((policy) => {
        const sources = HostedAppFrame.#sourcesOf(policy);
        //? `'none'`, or no source at all, is the app refusing every frame, and a source beside `'none'` cancels it.
        if (!sources?.length || sources.some((source) => source.toLowerCase() === "'none'")) return policy;
        const added = ancestors.filter((source) => !sources.includes(source));
        const widened = ["frame-ancestors", ...sources, ...added].join(" ");
        let isFirst = true;
        return policy
          .split(";")
          .map((directive) => {
            if (!isFirst || !HostedAppFrame.#isFrameAncestors(directive)) return directive;
            isFirst = false;
            return `${/^\s*/.exec(directive)?.[0] ?? ""}${widened}`;
          })
          .join(";");
      })
      .join(", ");
  }

  //? `Headers` joins a header sent twice with a comma, which no source can hold.
  static #policiesOf(written: string | null): string[] {
    return written ? written.split(",").map((policy) => policy.trim()) : [];
  }

  //? A browser reads the first of a repeated directive and drops the rest.
  static #sourcesOf(policy: string): string[] | null {
    const directive = policy.split(";").find((part) => HostedAppFrame.#isFrameAncestors(part));
    return directive === undefined ? null : directive.trim().split(/\s+/).slice(1);
  }

  static #isFrameAncestors(directive: string): boolean {
    return /^\s*frame-ancestors(\s|$)/i.test(directive);
  }
}
