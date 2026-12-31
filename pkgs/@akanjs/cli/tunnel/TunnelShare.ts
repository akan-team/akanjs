import { DevPort } from "@akanjs/devkit/akanApp/devPort";
import { CloudApi, GlobalConfig, type TunnelGrant } from "@akanjs/devkit/cloud";
import type { App, Workspace } from "@akanjs/devkit/command";
import { TunnelAgent } from "akanjs/server/tunnel";
import { TunnelGate } from "./TunnelGate";

export interface TunnelShareOptions {
  workspace: Workspace;
  host?: string;
  port?: number;
  ttlMinutes?: number;
  devRoutes?: boolean;
  onLost?: (reason: string) => void;
  /** The gateway ended a share that was open, and the URL no longer reaches the app. */
  onEnded?: (reason: string) => void;
}

// The agent lives in this process, not in a binary the user installs, so nothing stands between `akan tunnel` and a URL.
export class TunnelShare {
  readonly #api: CloudApi;
  readonly #agent: TunnelAgent;
  readonly #gate: TunnelGate | null;
  readonly grant: TunnelGrant;
  #closed = false;

  private constructor(api: CloudApi, agent: TunnelAgent, grant: TunnelGrant, gate: TunnelGate | null) {
    this.#api = api;
    this.#agent = agent;
    this.grant = grant;
    this.#gate = gate;
  }

  static async open(
    app: App,
    { workspace, host, port, ttlMinutes, devRoutes = false, onLost, onEnded }: TunnelShareOptions,
  ) {
    const api = await CloudApi.fromHost(workspace, await GlobalConfig.hostFor(workspace, host));
    const grant = await api.requestTunnel({ name: app.name, ...(ttlMinutes ? { ttlMinutes } : {}) });
    const appOrigin = `http://localhost:${port ?? (await DevPort.currentOf(app))}`;
    // A dev server serves devtools, the HMR socket and source maps to whoever asks, so a share passes a gate first.
    const gate = devRoutes ? null : new TunnelGate(appOrigin);
    let share: TunnelShare | null = null;
    const agent = new TunnelAgent({
      gatewayUrl: grant.gatewayUrl,
      token: grant.token,
      hostnames: [grant.hostname],
      origin: gate?.origin ?? appOrigin,
      name: app.name,
      ...(onLost ? { onLost } : {}),
      //? Before the share is open the same error is what `start()` throws.
      onFatal: (error) => {
        if (share && share.#end()) onEnded?.(error.message);
      },
    });
    try {
      await agent.start();
    } catch (error) {
      gate?.stop();
      throw error;
    }
    share = new TunnelShare(api, agent, grant, gate);
    return share;
  }

  static exposureNotice(appName: string, devRoutes: boolean) {
    const reach = `Anyone with this URL reaches ${appName} on this machine, without signing in.`;
    return devRoutes
      ? `${reach} --dev-routes also hands them devtools, the HMR socket and source maps.`
      : `${reach} Devtools, the HMR socket and source maps stay local; \`akan tunnel --dev-routes\` shares them too.`;
  }

  get url() {
    return this.grant.url;
  }

  //* Nothing is handed back: a session that took the hostname over may hold the same grant.
  #end() {
    if (this.#closed) return false;
    this.#closed = true;
    this.#gate?.stop();
    return true;
  }

  /** Stops the agent and hands the hostname back, so a share does not outlive the process that opened it. */
  async close() {
    if (this.#closed) return;
    this.#closed = true;
    await this.#agent.stop("cli exited");
    this.#gate?.stop();
    try {
      await this.#api.revokeTunnel(this.grant.code);
    } catch {
      // The share expires on its own TTL, and failing to release it must not stop the CLI from exiting.
    }
  }
}
