import path from "node:path";
import { until } from "akanjs/test";

interface PageAnswer {
  value?: unknown;
  code?: string;
}

interface DeviceOption {
  isVerified?: boolean;
}

export interface DeviceCredential {
  credentialId: string;
  signCount: number;
}

/** Headless Chrome on a localhost page of its own, with devices of Chrome's virtual authenticator. */
export class PasskeyBrowser {
  readonly #server: Bun.Server<undefined>;
  readonly #view: Bun.WebView;
  private constructor(server: Bun.Server<undefined>, view: Bun.WebView) {
    this.#server = server;
    this.#view = view;
  }
  static async open() {
    const built = await Bun.build({
      entrypoints: [path.join(import.meta.dir, "../webkit/passkeyPage.fixture.tsx")],
      target: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
    });
    const script = (await built.outputs[0]?.text()) ?? "";
    const env = {
      AKAN_PUBLIC_APP_NAME: "shared",
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
      AKAN_PUBLIC_ENV: "testing",
      AKAN_PUBLIC_OPERATION_MODE: "local",
    };
    const html = `<!doctype html><title>Passkeys</title><div id="root"></div>
<script>globalThis.process=${JSON.stringify({ env })}</script><script type="module" src="/page.js"></script>`;
    const server = Bun.serve({
      hostname: "localhost",
      port: 0,
      fetch: ({ url }) =>
        url.endsWith("/page.js")
          ? new Response(script, { headers: { "content-type": "text/javascript" } })
          : new Response(html, { headers: { "content-type": "text/html" } }),
    });
    const view = new Bun.WebView({ backend: "chrome", width: 800, height: 600 });
    await view.navigate("about:blank");
    await view.cdp("WebAuthn.enable", { enableUI: false });
    const browser = new PasskeyBrowser(server, view);
    await view.navigate(`http://localhost:${server.port}/`);
    await until(async () => await browser.#read("globalThis.passkey?.isSupported"), 15_000);
    return browser;
  }
  async addDevice({ isVerified = true }: DeviceOption = {}) {
    const { authenticatorId } = (await this.#view.cdp("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: isVerified,
        automaticPresenceSimulation: true,
      },
    })) as { authenticatorId: string };
    return authenticatorId;
  }
  async takeAway(authenticatorId: string) {
    const { credentials } = (await this.#view.cdp("WebAuthn.getCredentials", { authenticatorId })) as {
      credentials: DeviceCredential[];
    };
    await this.#view.cdp("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    return credentials;
  }
  async give(authenticatorId: string, credential: DeviceCredential) {
    await this.#view.cdp("WebAuthn.addCredential", { authenticatorId, credential });
  }
  async setVerified(authenticatorId: string, isUserVerified: boolean) {
    await this.#view.cdp("WebAuthn.setUserVerified", { authenticatorId, isUserVerified });
  }
  async create(options: unknown) {
    return await this.#ask(`passkey.create(${JSON.stringify(options)})`);
  }
  async get(options: unknown, { autofill = false } = {}) {
    return await this.#ask(`passkey.get(${JSON.stringify(options)}, ${JSON.stringify({ autofill })})`);
  }
  close() {
    this.#view.close();
    void this.#server.stop(true);
  }
  async #ask(act: string): Promise<PageAnswer> {
    await this.#view.evaluate(`void answer(${act})`);
    const answered = (await until(async () => await this.#read("answers[0]"), 15_000)) as PageAnswer;
    await this.#view.evaluate("void answers.splice(0)");
    return answered;
  }
  async #read(expression: string) {
    return JSON.parse(await this.#view.evaluate(`JSON.stringify(${expression} ?? null)`)) as unknown;
  }
}
