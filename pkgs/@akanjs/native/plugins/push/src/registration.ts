// What a desktop app keeps of its push registration: the key in the system's secret store, and beside it, in a file of the
// app's folder, the server and person it is for and which messages were shown. No message's content is kept.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { createSecretStore, type SecretStore } from "../../../packages/desktop/src/secretStore.ts";
import type { PushAddress } from "./connection.ts";

/** More than the server keeps waiting for one device, which is all it can send again. */
const REMEMBERED = 100;
const KEY = "key";
const KEY_PATTERN = /^[\w-]{43}$/;

interface Kept {
  address: PushAddress | null;
  /** `isShown` false: written down just before it was shown, so an app that ended there knows it may not have been. */
  messages: { id: string; isShown: boolean; isConfirmed: boolean }[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const isLoopback = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);

/** A server of this computer: its port is another one at each start, so a page has to name it. */
export const isLocalServer = (url: string) => isLoopback(new URL(url).hostname);

const isSameServer = (a: string, b: string) =>
  new URL(a).host === new URL(b).host || (isLocalServer(a) && isLocalServer(b));

export const tokenOf = (key: string) => createHash("sha256").update(key).digest("hex");

export class PushRegistration {
  readonly #file: string;
  readonly #secrets: SecretStore;
  #kept: Kept | null = null;

  constructor(ctx: Pick<DesktopContext, "app" | "appDataDir" | "dev" | "shell">, secrets?: SecretStore) {
    //? A debug build has the release app's id: it must neither answer to its key nor take its messages.
    const name = ctx.dev ? "push-debug" : "push";
    this.#file = join(ctx.appDataDir, `${name}.json`);
    this.#secrets =
      secrets ??
      createSecretStore({
        service: `${ctx.app.id}.akan-native.${name}`,
        file: join(ctx.appDataDir, `${name}-key.json`),
        label: `${ctx.app.name} ${ctx.dev ? "debug push" : "push"}`,
        shell: ctx.shell,
      });
  }

  /** Whether this installation ever registered: an app that did not has nothing to read a secret store for. */
  get exists() {
    return existsSync(this.#file);
  }

  get address() {
    return this.#read().address;
  }

  async key() {
    const key = await this.#secrets.get(KEY);
    return key && KEY_PATTERN.test(key) ? key : null;
  }

  /** The key this installation has, or a new one. */
  async makeKey() {
    const held = await this.key();
    if (held) return held;
    const key = randomBytes(32).toString("base64url");
    await this.#secrets.set(KEY, key);
    this.#write({ address: null, messages: [] });
    return key;
  }

  /** False when the key was given to another server, which could then answer to it here in the device's place. */
  serves({ url }: PushAddress) {
    const { address } = this.#read();
    return !address || isSameServer(address.url, url);
  }

  assign(address: PushAddress) {
    this.#write({ ...this.#read(), address });
  }

  forget() {
    this.#secrets.clear();
    this.#kept = null;
    rmSync(this.#file, { force: true });
  }

  stateOf(messageId: string) {
    const message = this.#read().messages.find(({ id }) => id === messageId);
    if (!message) return "new";
    return message.isShown ? "shown" : "showing";
  }

  showing(messageId: string) {
    this.#mark(messageId, { isShown: false, isConfirmed: false });
  }

  shown(messageId: string) {
    this.#mark(messageId, { isShown: true, isConfirmed: false });
  }

  confirmed(messageIds: string[]) {
    const { address, messages } = this.#read();
    this.#write({
      address,
      messages: messages.map((message) =>
        messageIds.includes(message.id) ? { ...message, isConfirmed: true } : message,
      ),
    });
  }

  get unconfirmed() {
    return this.#read()
      .messages.filter(({ isShown, isConfirmed }) => isShown && !isConfirmed)
      .map(({ id }) => id);
  }

  #mark(id: string, state: { isShown: boolean; isConfirmed: boolean }) {
    const { address, messages } = this.#read();
    const others = messages.filter((message) => message.id !== id);
    this.#write({ address, messages: [...others, { id, ...state }].slice(-REMEMBERED) });
  }

  #read(): Kept {
    this.#kept ??= this.#parsed();
    return this.#kept;
  }

  #parsed(): Kept {
    const kept: Kept = { address: null, messages: [] };
    if (!this.exists) return kept;
    try {
      const { address, messages } = JSON.parse(readFileSync(this.#file, "utf8")) as Record<string, unknown>;
      if (isRecord(address) && typeof address.url === "string" && URL.canParse(address.url))
        if (typeof address.userId === "string") kept.address = { url: address.url, userId: address.userId };
      if (Array.isArray(messages))
        for (const message of messages)
          if (isRecord(message) && typeof message.id === "string")
            kept.messages.push({
              id: message.id,
              isShown: message.isShown === true,
              isConfirmed: message.isConfirmed === true,
            });
    } catch {
      console.warn(
        "[akan-native] push: what was kept of the registration is unreadable; the next visit registers again",
      );
    }
    return kept;
  }

  #write(kept: Kept) {
    this.#kept = kept;
    mkdirSync(dirname(this.#file), { recursive: true });
    const written = `${this.#file}.tmp`;
    writeFileSync(written, JSON.stringify(kept), { mode: 0o600 });
    renameSync(written, this.#file);
  }
}
