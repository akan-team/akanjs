import path from "node:path";
import type { BunPlugin } from "bun";
import type { App } from "../command";
import { RegistryMetadataFingerprint } from "../frontendBuild/registryMetadataFingerprint";
import { WatchRootResolver } from "../frontendBuild/watchRootResolver";
import { SignalDescriptors } from "../transforms/signalDescriptors";

//* The signals a route build's SSR bundle holds. `lib/useClient.ts` takes them through a macro, and Bun keeps a macro's
//* modules for the life of the process: once one of their sources is saved, a process of its own reads them instead.
//* Made before the first route build, whose macro may read a save made while it runs or miss it.
export class RouteSignals {
  static readonly #sources = [new Bun.Glob("**/*.{signal,document,constant}.ts")];
  readonly #app: App;
  readonly #atStart: Promise<string>;
  #saved: { stamp: string; descriptors: SignalDescriptors } | null = null;

  constructor(app: App) {
    this.#app = app;
    this.#atStart = this.#stampOf(new WatchRootResolver(app).resolveScopes()).catch(() => "");
  }

  async plugins(): Promise<BunPlugin[]> {
    const scopes = await new WatchRootResolver(this.#app).resolveScopes();
    const stamp = await this.#stampOf(scopes);
    if (stamp === (await this.#atStart)) return [];
    if (this.#saved?.stamp !== stamp) this.#saved = { stamp, descriptors: await this.#descriptorsOf(scopes) };
    return [this.#saved.descriptors.pluginOf(() => [])];
  }

  async #stampOf(scopes: string[] | Promise<string[]>): Promise<string> {
    return await RegistryMetadataFingerprint.of(await scopes, () => true, RouteSignals.#sources);
  }

  async #descriptorsOf(scopes: string[]): Promise<SignalDescriptors> {
    const { workspaceRoot } = this.#app.workspace;
    const signed = await Promise.all(
      scopes.map(async (scope) => ((await Bun.file(path.join(scope, "lib/sig.ts")).exists()) ? [scope] : [])),
    );
    return new SignalDescriptors(
      workspaceRoot,
      signed.flat().map((scope) => path.relative(workspaceRoot, scope)),
      {
        onUnread: (reason) =>
          this.#app.logger.warn(`${reason}, so the server renders pages with the signals from before the last save`),
      },
    );
  }
}
