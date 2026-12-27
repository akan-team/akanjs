// Guarded secrets on a Mac. The shell asks the Keychain (native/desktop/src/locked.rs) and answers with its codes; their
// meaning is decided here. It needs the app id a provisioning profile vouches for, so the build tells the page of an app
// without one that setLocked and getLocked are unsupported (packages/cli/src/platforms/desktop.ts).
import { AkanNativeError, type ErrorCode } from "../../../packages/core/src/index.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";

/** errSecMissingEntitlement. */
const NO_PROFILE = -34018;

/** OSStatus of the Keychain. */
const FAILURES: Readonly<Record<number, readonly [code: ErrorCode, message: string]>> = {
  [-128]: ["CANCELLED", "the prompt was cancelled"],
  [-25293]: ["PERMISSION_DENIED", "macOS could not confirm who is there"],
  [-25308]: ["PERMISSION_DENIED", "the Keychain can ask nobody now"],
  [NO_PROFILE]: [
    "UNSUPPORTED",
    "a Mac app keeps guarded secrets only with a provisioning profile (native.desktop.provisioningProfile)",
  ],
};

const succeeded = ({ code }: { code: number }) => {
  if (code === 0) return;
  const [failure, message] = FAILURES[code] ?? ["INTERNAL", `the Keychain answered ${code}`];
  throw new AkanNativeError(failure, message);
};

export class LockedSecrets {
  readonly #service: (ctx: DesktopContext) => string;
  #asking = false;
  /** The write under way. The shell runs each op on a thread of its own, so the order is kept here. */
  #writing: Promise<unknown> | null = null;

  constructor(service: (ctx: DesktopContext) => string) {
    this.#service = service;
  }

  async set(ctx: DesktopContext, account: string, value: string): Promise<void> {
    const answer = await this.#write(ctx, "locked.set", { account, value });
    if (answer.code !== 0 && answer.code !== NO_PROFILE) {
      const { credential } = (await ctx.shell("biometric.status")) as { credential: boolean };
      if (!credential)
        throw new AkanNativeError("PERMISSION_DENIED", "macOS keeps a guarded secret only for a user with a password");
    }
    succeeded(answer);
  }

  async get(ctx: DesktopContext, account: string, reason: string): Promise<string | null> {
    if (this.#asking) throw new AkanNativeError("CANCELLED", "another prompt is open");
    const cancel = () =>
      void ctx
        .shell("locked.cancel")
        .catch((error: unknown) => console.warn("[akan-native] locked.cancel failed", error));
    this.#asking = true;
    ctx.signal?.addEventListener("abort", cancel, { once: true });
    try {
      if (this.#writing) await this.#writing;
      if (ctx.signal?.aborted) throw new AkanNativeError("CANCELLED", "the call was given up");
      const answer = await this.#ask(ctx, "locked.get", { account, reason });
      succeeded(answer);
      return answer.value ?? null;
    } finally {
      this.#asking = false;
      ctx.signal?.removeEventListener("abort", cancel);
    }
  }

  /** One guarded secret, or all of the app's. An app without a profile has none. */
  async remove(ctx: DesktopContext, account?: string): Promise<void> {
    const answer = await this.#write(ctx, "locked.remove", account === undefined ? {} : { account });
    if (answer.code !== NO_PROFILE) succeeded(answer);
  }

  async #write(ctx: DesktopContext, op: string, args: Record<string, string>) {
    const before = this.#writing;
    const answer = before ? before.then(() => this.#ask(ctx, op, args)) : this.#ask(ctx, op, args);
    const ended = answer.catch(() => undefined);
    this.#writing = ended;
    try {
      return await answer;
    } finally {
      if (this.#writing === ended) this.#writing = null;
    }
  }

  async #ask(ctx: DesktopContext, op: string, args: Record<string, string>) {
    return (await ctx.shell(op, { service: this.#service(ctx), ...args })) as { code: number; value?: string | null };
  }
}
