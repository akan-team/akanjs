// Desktop: the app's background part keeps one connection to the server (connection.ts) and shows what arrives through the
// system's notifications, with no window open too. Nothing arrives while the app is not running: the server keeps the
// last messages for an hour, and they come when it starts again.
import { createHash } from "node:crypto";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { RetainedEvents } from "../../../packages/core/src/kernel.ts";
import {
  createNotificationPermission,
  type NativeRequest,
  notificationData,
  notifyShell,
  permissionStatus,
} from "../../../packages/desktop/src/notifications.ts";
import {
  defineDesktopPlugin,
  type DesktopContext,
  type EmitTarget,
  type NativeEvent,
} from "../../../packages/desktop/src/plugin.ts";
import type { SecretStore } from "../../../packages/desktop/src/secretStore.ts";
import { type PushAddress, PushConnection, type PushConnectionOptions } from "./connection.ts";
import type { PushAction, PushApi, PushEvents, PushMessage, PushPresentation, PushToken } from "./index.ts";
import { isLocalServer, PushRegistration, tokenOf } from "./registration.ts";

const PREFIX = "push-";
const TEXTS = ["title", "subtitle", "body", "url", "imageUrl", "tag"] as const;
/** What is left of the 2 s the host waits for every plugin when the app quits. */
const LAST_CONFIRM_MS = 1_000;

export interface DesktopPushOptions {
  secrets?: SecretStore;
  platform?: NodeJS.Platform;
  connection?: Pick<PushConnectionOptions, "timing" | "random" | "now" | "dial">;
}

type Texts = Partial<Record<(typeof TEXTS)[number], string>>;

interface Arrived extends Texts {
  messageId: string;
  badge?: number;
}

function arrivedOf(value: unknown): Arrived | null {
  if (!value || typeof value !== "object") return null;
  const { messageId, badge, ...rest } = value as Record<string, unknown>;
  if (typeof messageId !== "string" || !/^[\w-]{1,64}$/.test(messageId)) return null;
  const arrived: Arrived = { messageId };
  for (const name of TEXTS) {
    const text = rest[name];
    if (typeof text === "string") arrived[name] = text;
  }
  if (typeof badge === "number" && Number.isSafeInteger(badge) && badge >= 0) arrived.badge = badge;
  return arrived;
}

//? Of a fixed length: Windows takes no notification tag over 64 characters, and an app names its own.
const notificationId = ({ messageId, tag }: Arrived) =>
  `${PREFIX}${createHash("sha256")
    .update(tag ? `tag:${tag}` : `message:${messageId}`)
    .digest("hex")
    .slice(0, 32)}`;

const bodyOf = ({ subtitle, body }: Arrived) => [subtitle, body].filter(Boolean).join("\n");

function messageOf(arrived: Arrived): PushMessage {
  const { messageId, title, url, imageUrl, tag, badge } = arrived;
  const body = bodyOf(arrived);
  const data = { url, imageUrl, tag, badge };
  return {
    id: messageId,
    ...(title === undefined ? {} : { title }),
    ...(body ? { body } : {}),
    data: Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)),
  };
}

function actionOf(r: NativeRequest): PushAction {
  const { messageId, ...data } = notificationData(r) ?? {};
  return {
    actionId: "tap",
    message: {
      ...(typeof messageId === "string" ? { id: messageId } : {}),
      ...(r.title ? { title: r.title } : {}),
      ...(r.body ? { body: r.body } : {}),
      data,
    },
  };
}

function addressOf(args: unknown, isDev: boolean): PushAddress {
  const { url, userId } = (args ?? {}) as { url?: unknown; userId?: unknown };
  if (typeof userId !== "string" || !userId)
    throw new AkanNativeError("INVALID_ARGS", "userId must be a non-empty string");
  const server = typeof url === "string" && URL.canParse(url) ? new URL(url) : null;
  if (!server || !["ws:", "wss:"].includes(server.protocol) || server.username || server.password)
    throw new AkanNativeError("INVALID_ARGS", "url must be the server's WebSocket address (wss://…)");
  if (server.protocol === "ws:" && !isDev && !isLocalServer(server.href))
    throw new AkanNativeError("INVALID_ARGS", "push needs a server on https: its key would cross the network readable");
  return { url: server.href, userId };
}

export function createDesktopPush(options: DesktopPushOptions = {}) {
  const platform = options.platform ?? process.platform;
  const permission = createNotificationPermission("push");
  const taps = new RetainedEvents<PushAction>();
  const presentations = new Map<number, PushPresentation>();
  const received = new Set<(message: PushMessage) => unknown>();
  const tokens = new Set<(token: PushToken) => unknown>();
  const revoked = new Set<(ended: { token: string }) => unknown>();
  let listens = 0;
  let front: number | null = null;
  let isQuitting = false;
  let kept: PushRegistration | null = null;
  let connection: PushConnection | null = null;
  /** The key is made, given up and used one call at a time. */
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = turn.then(run, run);
    turn = next.catch(() => undefined);
    return next;
  };
  /** One message after the other: two of one tag must end in the order they were sent in. */
  let showing: Promise<void> = Promise.resolve();

  const registrationOf = (ctx: DesktopContext) => (kept ??= new PushRegistration(ctx, options.secrets));
  const pushTokenOf = (key: string): PushToken => ({
    token: tokenOf(key),
    provider: "akan",
    platform: platform === "darwin" ? "macos" : platform === "win32" ? "windows" : "linux",
  });

  const isShown = (message: PushMessage) => {
    if (front === null) return true;
    const { banner, list, except } = presentations.get(front) ?? {};
    if (!banner && !list) return false;
    const value = except ? message.data[except.key] : undefined;
    return typeof value !== "string" || !except?.values.includes(value);
  };

  const present = async (ctx: DesktopContext, arrived: Arrived) => {
    const message = messageOf(arrived);
    const { messageId, badge } = arrived;
    for (const emit of received) emit(message);
    if (badge !== undefined && (front === null || presentations.get(front)?.badge))
      await ctx.shell("dock.setBadge", { label: badge ? String(badge) : null }).catch(() => undefined);
    if (arrived.title !== undefined && isShown(message))
      await notifyShell(ctx, "notify.add", {
        items: [
          {
            id: notificationId(arrived),
            title: arrived.title,
            body: bodyOf(arrived),
            at: Date.now(),
            data: JSON.stringify({ messageId, ...message.data }),
          },
        ],
      });
  };

  const isOnScreen = async (ctx: DesktopContext, messageId: string) =>
    ((await notifyShell(ctx, "notify.delivered").catch(() => [])) as NativeRequest[]).some(
      (r) => r.id?.startsWith(PREFIX) && notificationData(r)?.messageId === messageId,
    );

  const removeShown = async (ctx: DesktopContext) => {
    const delivered = (await notifyShell(ctx, "notify.delivered")) as NativeRequest[];
    const ids = delivered.flatMap(({ id }) => (id?.startsWith(PREFIX) ? [id] : []));
    if (ids.length) await notifyShell(ctx, "notify.removeDelivered", { ids });
  };

  const receive = async (ctx: DesktopContext, from: PushConnection, arrived: Arrived) => {
    if (isQuitting || connection !== from) return;
    const { messageId } = arrived;
    const registration = registrationOf(ctx);
    const state = registration.stateOf(messageId);
    if (state === "new") registration.showing(messageId);
    if (state === "new" || (state === "showing" && !(await isOnScreen(ctx, messageId))))
      await present(ctx, arrived).catch((error: unknown) =>
        console.warn(`[akan-native] push: a message was not shown (${AkanNativeError.from(error).code})`),
      );
    //? The person signed out while the system was putting it on the screen.
    if (registration.stateOf(messageId) === "new") return await removeShown(ctx).catch(() => undefined);
    registration.shown(messageId);
    connection?.confirm();
  };

  const hangUp = () => {
    connection?.stop();
    connection = null;
  };

  const forget = async (ctx: DesktopContext) => {
    hangUp();
    const registration = registrationOf(ctx);
    const hadShown = registration.exists;
    registration.forget();
    if (hadShown) await removeShown(ctx).catch(() => undefined);
  };

  const open = async (ctx: DesktopContext) => {
    const registration = registrationOf(ctx);
    const key = await registration.key();
    const { address } = registration;
    if (!key || !address || isQuitting) return;
    hangUp();
    const token = tokenOf(key);
    const opened = new PushConnection({
      ...address,
      ...options.connection,
      key,
      token,
      onMessages: (messages) => {
        for (const arrived of messages.map(arrivedOf))
          if (arrived)
            showing = showing
              .then(async () => await receive(ctx, opened, arrived))
              .catch((error: unknown) =>
                console.error(`[akan-native] push: a message was lost (${AkanNativeError.from(error).code})`),
              );
      },
      unconfirmed: () => registration.unconfirmed,
      onConfirmed: (messageIds) => registration.confirmed(messageIds),
      onEnded: () => {
        console.info("[akan-native] push: the server ended this registration; the app has to register again");
        void inTurn(async () => {
          if (connection !== opened) return;
          await forget(ctx);
          for (const emit of revoked) emit({ token });
        });
      },
    });
    connection = opened;
    opened.start();
  };

  const connect = async (ctx: DesktopContext, address: PushAddress) => {
    const registration = registrationOf(ctx);
    if (!(await registration.key())) throw new AkanNativeError("NOT_FOUND", "register() comes before connect()");
    if (!registration.serves(address)) {
      await forget(ctx);
      const token = pushTokenOf(await registration.makeKey());
      for (const emit of tokens) emit(token);
      throw new AkanNativeError(
        "NOT_ALLOWED",
        "the key belongs to another server; the new one came as the event token",
      );
    }
    const { address: held } = registration;
    if (connection && held?.url === address.url && held.userId === address.userId) return connection.hurry();
    if (held && held.userId !== address.userId) await removeShown(ctx).catch(() => undefined);
    registration.assign(address);
    await open(ctx);
  };

  const onNotification = (e: NativeEvent) => {
    const r = e.notification as NativeRequest | undefined;
    if (e.event === "action" && r?.ours && r.id?.startsWith(PREFIX)) taps.emit(actionOf(r), true);
  };

  const onWindow = ({ event, window, value }: NativeEvent) => {
    if (event === "focused" && typeof window === "number") {
      if (value === true) front = window;
      else if (front === window) front = null;
    } else if (event === "destroyed" && front === window) front = null;
  };

  const source =
    <T>(listeners: Set<(data: T) => unknown>) =>
    (emit: (data: T, target?: EmitTarget) => number[] | void) => {
      const listener = (data: T) => emit(data);
      listeners.add(listener);
      return () => listeners.delete(listener);
    };

  return defineDesktopPlugin<PushApi, PushEvents>({
    id: "push",
    setup(ctx) {
      ctx.onNativeEvent("notification", onNotification);
      ctx.onNativeEvent("window", onWindow);
      ctx.onQuit(async () => {
        isQuitting = true;
        await Promise.race([showing, Bun.sleep(LAST_CONFIRM_MS / 2)]);
        await connection?.finish(LAST_CONFIRM_MS / 2);
      });
      //? The first notify.* op of an .msix registers the class Windows waits for when a click started the app.
      if (ctx.app.packagedAs === "msix")
        ctx.onNativeEvent("init", () => void permissionStatus(ctx).catch(() => undefined));
      const registration = registrationOf(ctx);
      const { address } = registration.exists ? registration : { address: null };
      //? A server of this computer may answer on another port by now; the page that opens with the app names it.
      if (!address || isLocalServer(address.url)) return;
      ctx.onNativeEvent(
        "init",
        () =>
          void inTurn(async () => await open(ctx)).catch((error: unknown) =>
            console.warn(`[akan-native] push: the kept key cannot be read (${AkanNativeError.from(error).code})`),
          ),
      );
    },
    onDocumentEnd: ({ window }) => void presentations.delete(window),
    methods: {
      checkPermission: async (_args, ctx) => ({ display: await permission.check(ctx) }),
      requestPermission: async (_args, ctx) => ({ display: await permission.request(ctx) }),
      register: async (_args, ctx) => pushTokenOf(await inTurn(async () => await registrationOf(ctx).makeKey())),
      unregister: async (_args, ctx) => {
        hangUp();
        await inTurn(async () => await forget(ctx));
      },
      setForegroundPresentation(args, ctx) {
        presentations.set(ctx.window ?? 1, args ?? {});
      },
      connect: async (args, ctx) => {
        const address = addressOf(args, ctx.dev);
        await inTurn(async () => await connect(ctx, address));
      },
    },
    events: {
      token: source(tokens),
      received: source(received),
      revoked: source(revoked),
      action(emit) {
        const key = String(++listens);
        taps.listen(key, (action) => (emit(action, "focused")?.length ?? 1) > 0);
        return () => taps.unlisten(key);
      },
    },
  });
}

export default createDesktopPush();
