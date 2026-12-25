import { dayjs, enumOf, ID } from "akanjs/base";
import { via } from "akanjs/constant";

import { NotiLevel } from "../notification/notification.constant";

export class PushLogStatus extends enumOf("pushLogStatus", ["unread", "read"] as const) {}

export class PushLogInput extends via((field) => ({
  user: field(ID, { ref: "user", immutable: true, cascade: "removeWith" }),
  title: field(String, { text: "title", immutable: true }),
  content: field(String, { default: "", text: "desc", immutable: true }),
  url: field(String).optional(),
  tag: field(String).optional(), // the push's collapse key, which names the conversation or record it is about
  level: field(NotiLevel, { default: "notice" }),
})) {}

export class PushLogObject extends via(PushLogInput, (field) => ({
  status: field(PushLogStatus, { default: "unread" }),
})) {}

export class LightPushLog extends via(
  PushLogObject,
  ["user", "title", "content", "url", "tag", "level", "status"] as const,
  (resolve) => ({}),
) {
  isUnread() {
    return this.status === "unread";
  }
  ago(now = dayjs()): { unit: "now" | "minute" | "hour" | "day" | "date"; count: number } {
    const minutes = now.diff(this.createdAt, "minute");
    if (minutes < 1) return { unit: "now", count: 0 };
    if (minutes < 60) return { unit: "minute", count: minutes };
    if (minutes < 60 * 24) return { unit: "hour", count: Math.floor(minutes / 60) };
    if (minutes < 60 * 24 * 7) return { unit: "day", count: Math.floor(minutes / (60 * 24)) };
    return { unit: "date", count: 0 };
  }
}

export class PushLog extends via(PushLogObject, LightPushLog, (resolve) => ({})) {
  static readonly keepDays = 30;
}

export class PushLogInsight extends via(PushLog, (field) => ({})) {}
