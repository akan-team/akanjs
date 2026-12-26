// What the server sends to a desktop app, and what a page and the system's notification get of it.
import { createHash } from "node:crypto";
import { type NativeRequest, notificationData } from "../../../packages/desktop/src/notifications.ts";
import type { PushAction, PushMessage } from "./index.ts";

const PREFIX = "push-";
const TEXTS = ["title", "subtitle", "body", "url", "imageUrl", "tag"] as const;

type Texts = Partial<Record<(typeof TEXTS)[number], string>>;

export interface Arrived extends Texts {
  messageId: string;
  badge?: number;
}

export function arrivedOf(value: unknown): Arrived | null {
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
export const notificationId = ({ messageId, tag }: Arrived) =>
  `${PREFIX}${createHash("sha256")
    .update(tag ? `tag:${tag}` : `message:${messageId}`)
    .digest("hex")
    .slice(0, 32)}`;

/** Whether a notification of the system's is one that `notificationId` named. */
export const isPush = ({ id }: NativeRequest) => id?.startsWith(PREFIX) === true;

export const bodyOf = ({ subtitle, body }: Arrived) => [subtitle, body].filter(Boolean).join("\n");

export function messageOf(arrived: Arrived): PushMessage {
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

export function actionOf(r: NativeRequest): PushAction {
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
