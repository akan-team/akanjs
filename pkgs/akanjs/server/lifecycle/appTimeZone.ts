import type { Logger } from "akanjs/common";

/** `i18n.timeZone` as the `TZ` of the server's processes: `Date`, `dayjs` and `Bun.cron` all read it. */
export class AppTimeZone {
  //? On globalThis: a build applies it in akan.env.js, and main.js, another bundle, has the logger.
  static readonly #hostKey = Symbol.for("akan.hostTimeZone");

  static apply(env: NodeJS.ProcessEnv = process.env): void {
    const timeZone = env.AKAN_PUBLIC_TIME_ZONE;
    if (!timeZone || env.TZ === timeZone) return;
    if (env.TZ) (globalThis as Record<symbol, unknown>)[AppTimeZone.#hostKey] = env.TZ;
    env.TZ = timeZone;
  }

  static tell(logger: Pick<Logger, "warn">): void {
    const host = (globalThis as Record<symbol, unknown>)[AppTimeZone.#hostKey];
    if (host)
      logger.warn(
        `This app keeps ${process.env.TZ}, its i18n.timeZone in akan.config.ts, and not the TZ=${host} it was started with.`,
      );
  }
}
