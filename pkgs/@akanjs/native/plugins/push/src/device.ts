import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { SecretStore } from "../../../packages/desktop/src/secretStore.ts";
import { mayStay } from "./appServer.ts";
import { type PushAddress, PushConnection, type PushConnectionOptions } from "./connection.ts";
import type { PushToken } from "./index.ts";
import { type Arrived, arrivedOf } from "./message.ts";
import { isLocalServer, PushRegistration, tokenOf } from "./registration.ts";
import type { PushScreen } from "./screen.ts";

/** What is left of the 2 s the host waits for every plugin when the app quits. */
const LAST_CONFIRM_MS = 1_000;

export interface PushDeviceOptions {
  secrets?: SecretStore;
  platform?: NodeJS.Platform;
  connection?: Pick<PushConnectionOptions, "timing" | "random" | "now" | "dial">;
}

const warn = (what: string) => (error: unknown) =>
  console.warn(`[akan-native] push: ${what} (${AkanNativeError.from(error).code})`);

/** This installation as the server knows it: its key, the one connection opened with it, and what came over that. */
export class PushDevice {
  readonly #tokens = new Set<(token: PushToken) => unknown>();
  #unheardToken: PushToken | null = null;
  readonly revoked = new Set<(ended: { token: string }) => unknown>();
  readonly #screen: PushScreen;
  readonly #options: PushDeviceOptions;
  #registration: PushRegistration | null = null;
  #connection: PushConnection | null = null;
  #isQuitting = false;
  /** The key is made, given up and used one call at a time. */
  #turn: Promise<unknown> = Promise.resolve();
  /** One message after the other: two of one tag must end in the order they were sent in. */
  #showing: Promise<void> = Promise.resolve();

  constructor(screen: PushScreen, options: PushDeviceOptions) {
    this.#screen = screen;
    this.#options = options;
  }

  listenToken(emit: (token: PushToken) => unknown) {
    this.#tokens.add(emit);
    if (this.#unheardToken) emit(this.#unheardToken);
    this.#unheardToken = null;
    return () => this.#tokens.delete(emit);
  }

  async register(ctx: DesktopContext) {
    return this.#tokenOf(await this.#inTurn(async () => await this.#registrationOf(ctx).makeKey()));
  }

  async unregister(ctx: DesktopContext) {
    this.#hangUp();
    await this.#inTurn(async () => await this.#forget(ctx));
  }

  async connect(ctx: DesktopContext, address: PushAddress) {
    await this.#inTurn(async () => await this.#connect(ctx, address));
  }

  /** Whether an earlier run was connected, which `reconnect` goes on from. */
  knowsServer(ctx: DesktopContext) {
    const registration = this.#registrationOf(ctx);
    return registration.exists && registration.address !== null;
  }

  async reconnect(ctx: DesktopContext) {
    await this.#inTurn(async () => await this.#goOn(ctx)).catch(warn("the kept key cannot be read"));
  }

  async quit() {
    this.#isQuitting = true;
    await Promise.race([this.#showing, Bun.sleep(LAST_CONFIRM_MS / 2)]);
    await this.#connection?.finish(LAST_CONFIRM_MS / 2);
  }

  #registrationOf(ctx: DesktopContext) {
    this.#registration ??= new PushRegistration(ctx, this.#options.secrets);
    return this.#registration;
  }

  #tokenOf(key: string): PushToken {
    const platform = this.#options.platform ?? process.platform;
    return {
      token: tokenOf(key),
      provider: "akan",
      platform: platform === "darwin" ? "macos" : platform === "win32" ? "windows" : "linux",
    };
  }

  #inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#turn.then(run, run);
    this.#turn = next.catch(() => undefined);
    return next;
  }

  async #receive(ctx: DesktopContext, from: PushConnection, arrived: Arrived) {
    if (this.#isQuitting || this.#connection !== from) return;
    const { messageId } = arrived;
    const registration = this.#registrationOf(ctx);
    const state = registration.stateOf(messageId);
    if (state === "new") registration.showing(messageId);
    if (state === "new" || (state === "showing" && !(await this.#screen.has(ctx, messageId))))
      await this.#screen.present(ctx, arrived).catch(warn("a message was not shown"));
    //? The person signed out while the system was putting it on the screen.
    if (registration.stateOf(messageId) === "new") return await this.#screen.clear(ctx).catch(() => undefined);
    registration.shown(messageId);
    this.#connection?.confirm();
  }

  #hangUp() {
    this.#connection?.stop();
    this.#connection = null;
  }

  async #forget(ctx: DesktopContext) {
    this.#hangUp();
    const registration = this.#registrationOf(ctx);
    const hadShown = registration.exists;
    registration.forget();
    this.#unheardToken = null;
    if (hadShown) await this.#screen.clear(ctx).catch(() => undefined);
  }

  async #goOn(ctx: DesktopContext) {
    const { address } = this.#registrationOf(ctx);
    if (!address) return;
    if (!mayStay(address.url, ctx)) {
      console.info("[akan-native] push: the kept server is none of this app's; the next page registers again");
      return await this.#forget(ctx);
    }
    //? It may answer on another port by now, so a page has to name it.
    if (!isLocalServer(address.url)) await this.#open(ctx);
  }

  async #open(ctx: DesktopContext) {
    const registration = this.#registrationOf(ctx);
    const key = await registration.key();
    const { address } = registration;
    if (!key || !address || this.#isQuitting) return;
    this.#hangUp();
    const token = tokenOf(key);
    const opened = new PushConnection({
      ...address,
      ...this.#options.connection,
      key,
      token,
      onMessages: (messages) => {
        for (const arrived of messages.map(arrivedOf))
          if (arrived)
            this.#showing = this.#showing
              .then(async () => await this.#receive(ctx, opened, arrived))
              .catch((error: unknown) =>
                console.error(`[akan-native] push: a message was lost (${AkanNativeError.from(error).code})`),
              );
      },
      unconfirmed: () => registration.unconfirmed,
      onConfirmed: (messageIds) => registration.confirmed(messageIds),
      onEnded: () => {
        console.info("[akan-native] push: the server ended this registration; the app has to register again");
        void this.#inTurn(async () => {
          if (this.#connection !== opened) return;
          await this.#forget(ctx);
          for (const emit of this.revoked) emit({ token });
        });
      },
    });
    this.#connection = opened;
    opened.start();
  }

  async #connect(ctx: DesktopContext, address: PushAddress) {
    const registration = this.#registrationOf(ctx);
    if (!(await registration.key())) throw new AkanNativeError("NOT_FOUND", "register() comes before connect()");
    if (!registration.serves(address)) {
      await this.#forget(ctx);
      const token = this.#tokenOf(await registration.makeKey());
      if (!this.#tokens.size) this.#unheardToken = token;
      for (const emit of this.#tokens) emit(token);
      throw new AkanNativeError(
        "NOT_ALLOWED",
        "the key belongs to another server; the new one came as the event token",
      );
    }
    const { address: held } = registration;
    if (this.#connection && held?.url === address.url && held.userId === address.userId)
      return this.#connection.hurry();
    if (held && held.userId !== address.userId) await this.#screen.clear(ctx).catch(() => undefined);
    registration.assign(address);
    await this.#open(ctx);
  }
}
