import { appendFileSync } from "node:fs";
import { dayjs } from "akanjs/base";

export class SideLog {
  static say(what: string, value: unknown) {
    const file = process.env.SIDES_LOG;
    if (file)
      appendFileSync(file, `${JSON.stringify({ side: process.env.SIDE, what, value: SideLog.shapeOf(value) })}\n`);
  }

  static shapeOf(value: unknown): unknown {
    if (value === undefined) return "undefined";
    if (value instanceof Date) return `Date ${value.toISOString()}`;
    if (dayjs.isDayjs(value)) return `Dayjs ${value.toISOString()}`;
    if (value instanceof Uint8Array) return `Bytes ${[...value].join(",")}`;
    if (value instanceof Map)
      return { Map: Object.fromEntries([...value].map(([key, item]) => [key, SideLog.shapeOf(item)])) };
    if (Array.isArray(value)) return value.map((item) => SideLog.shapeOf(item));
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, SideLog.shapeOf(item)]));
    return value;
  }
}
