import { getEnv } from "akanjs/base";
import { adapt } from "akanjs/service";

import { pushButtonsPlace } from "../common/pushButtonsPlace";
import type { ModulesOptions } from "../lib/option";
import { ApnsClient, type ApnsCredentials, type ApnsResult } from "./apnsClient";
import { FcmClient } from "./fcmClient";
import type { FcmPayload, FcmSender, FcmSendResponse } from "./fcmSender.helper";
import { PreviewMode } from "./previewMode";
import type {
  PushNotificationMessage,
  PushNotificationSender,
  PushSenderKind,
  PushSendResult,
  PushTarget,
  SilentPush,
} from "./pushNotificationServer.type";
import { SignalTestHarness } from "./signalTestHarness";

export type { PushNotificationMessage, PushNotificationSender, PushSenderKind, PushTarget, SilentPush };

// Apple and Google refuse a payload over 4 KB, and FCM's names each text twice; no screen shows more than this of it.
const bodyMaxChars = 500;
const titleMaxChars = 100;
//? Apple and Google take 4 KB, and Google's own names for the fields are a few letters longer than the ones measured here.
const payloadMaxBytes = 4_096 - 32;
const bodyMinBytes = 1_024;

const webTtlSec = 86_400;
const reasonMaxChars = 200;

// FCM v1 sends this for a bad token and a bad payload alike: only a batch that also succeeded blames the token.
const ambiguousTokenCode = "messaging/invalid-argument";

export interface PushNotificationServerOptions {
  // Android and the web.
  firebase?: {
    type: string;
    project_id: string;
    private_key_id: string;
    private_key: string;
    client_email: string;
  };
  // iOS: the app sends APNs device tokens, and the server signs its own requests with the team's .p8 key.
  apns?: ApnsCredentials;
  // Web only, paths under the app's own public/: the notification's picture, and the status-bar glyph Android draws
  // from the badge's alpha channel alone — a full-colour icon there is a white square.
  webIcon?: string;
  webBadge?: string;
}

interface FcmPayloadOption {
  origin?: string | null;
  webIcon?: string;
  webBadge?: string;
}

export class PushNotificationServer extends adapt("pushNotificationServer", ({ env, use }) => ({
  firebase: env((env: ModulesOptions) => env.pushNoti?.firebase),
  apns: env((env: ModulesOptions) => env.pushNoti?.apns),
  webIcon: env((env: ModulesOptions) => env.pushNoti?.webIcon),
  webBadge: env((env: ModulesOptions) => env.pushNoti?.webBadge),
  host: use<string>(),
})) {
  #apnsClient: ApnsClient | null = null;
  #fcmSender: FcmSender | null = null;
  readonly #fcmClient = new FcmClient();
  static readonly #phoneProviders = new Set<string>(["apns", "fcm"]);
  //? The browser's worker draws these out of the same `data` as the app's own keys.
  static readonly #drawnKeys = new Set(["title", "body", "image", "icon", "badge", "tag", "buttons"]);

  //? Google fetches a picture from outside, so a path of the app needs its host in front.
  static webUrlOf(url: string | undefined, origin: string | null) {
    if (!url || !origin || !url.startsWith("/") || url.startsWith("//")) return url;
    return new URL(url, origin).href;
  }

  static classifyFcmBatch(batch: string[], responses: FcmSendResponse[]) {
    const isPayloadAccepted = responses.some(({ success }) => success);
    const goneTokens: string[] = [];
    const failureCounts = new Map<string, number>();
    const reasons = new Map<string, string>();
    responses.forEach(({ error }, idx) => {
      if (!error) return;
      const token = batch[idx];
      const isGone =
        FcmClient.goneCodes.includes(error.code) || (isPayloadAccepted && error.code === ambiguousTokenCode);
      if (token && isGone) goneTokens.push(token);
      else {
        failureCounts.set(error.code, (failureCounts.get(error.code) ?? 0) + 1);
        if (error.message && !reasons.has(error.code))
          reasons.set(error.code, PushNotificationServer.#reasonOf(error.message, token));
      }
    });
    return { goneTokens, failureCounts, reasons };
  }

  //? A token is the address of somebody's phone, so the log holds none, whatever words FCM answers with.
  static #reasonOf(message: string, token: string | undefined) {
    return PushNotificationServer.#cut(token ? message.replaceAll(token, "<token>") : message, reasonMaxChars);
  }

  static failuresOf(failureCounts: Map<string, number>, reasons: Map<string, string> = new Map()) {
    return [...failureCounts]
      .map(([key, count]) => `${key} x${count}${reasons.has(key) ? ` (${reasons.get(key)})` : ""}`)
      .join(", ");
  }

  #warnFailures(
    provider: string,
    failureCounts: Map<string, number>,
    batchSize: number,
    reasons?: Map<string, string>,
  ) {
    if (!failureCounts.size) return;
    const failedNum = [...failureCounts.values()].reduce((sum, count) => sum + count, 0);
    const summary = PushNotificationServer.failuresOf(failureCounts, reasons);
    this.logger.warn(`${provider} push failed for ${failedNum}/${batchSize} tokens: ${summary}`);
  }

  override async onInit() {
    if (SignalTestHarness.isRunning()) return;
    if (this.apns) this.#apnsClient = new ApnsClient(this.apns);
    if (this.apns && !this.apns.environment && getEnv().environment !== "main")
      this.logger.warn(
        "iOS pushes go to both of Apple's environments, so to store builds too; pushNoti.apns.environment names one.",
      );
    if (!this.firebase) return;
    const { FcmSender } = await import("./fcmSender.helper");
    this.#fcmSender = new FcmSender(this.firebase);
  }

  override async onDestroy() {
    this.#apnsClient?.close();
  }

  static displayBodyOf(body: string, subtitle?: string) {
    if (!subtitle) return body;
    if (!body) return subtitle;
    return body.startsWith(`${subtitle}:`) ? body : `${subtitle}: ${body}`;
  }

  static resolveMessage(message: PushNotificationMessage, origin: string | null): PushNotificationMessage {
    const imageUrl = PushNotificationServer.webUrlOf(message.imageUrl, origin);
    const senderAvatarUrl = PushNotificationServer.webUrlOf(message.sender?.avatarUrl, origin);
    return {
      ...message,
      ...(imageUrl !== undefined ? { imageUrl } : {}),
      ...(message.sender
        ? {
            sender: {
              ...message.sender,
              ...(senderAvatarUrl !== undefined ? { avatarUrl: senderAvatarUrl } : {}),
            },
          }
        : {}),
    };
  }

  /**
   * The FCM payload shared by every Android and web target. `data` carries the deep link, badge count, and
   * sender metadata because the browser service worker, Android MessagingStyle handler, and native click bridge
   * all read them from there, and a `data` value must be a string.
   *
   * `webpush.notification` keys are passed verbatim to `showNotification`, so the image key is `image` — not the
   * `imageUrl` the other platform blocks use — and `tag` is what makes a second notification for the same
   * conversation replace the first instead of stacking.
   */
  static #wholeFcmPayloadOf(message: PushNotificationMessage, { origin = null, webIcon, webBadge }: FcmPayloadOption) {
    const { title, body, imageUrl, url, tag, sound, badge, conversationTitle, sender, data, expireAt } =
      PushNotificationServer.resolveMessage(message, origin);
    const subtitle = ApnsClient.secondLineOf(message);
    const leftMs = expireAt && Math.max(1_000, expireAt.getTime() - Date.now());
    const displayBody = PushNotificationServer.displayBodyOf(body, subtitle);
    //? Firebase refuses the whole message over a picture without a host, which is what a path stays on a local server.
    const androidImageUrl = [imageUrl, sender?.avatarUrl].find((picture) => picture && URL.canParse(picture));
    const messageData = {
      ...(data ?? {}),
      ...(url ? { url } : {}),
      ...(tag ? { tag } : {}),
      ...(badge !== undefined ? { badgeCount: `${badge}` } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(conversationTitle ? { conversationTitle } : {}),
      ...(sender
        ? {
            ...(sender.id ? { senderId: sender.id } : {}),
            senderName: sender.name,
            ...(sender.avatarUrl ? { senderAvatarUrl: sender.avatarUrl } : {}),
            ...(sender.kind ? { senderKind: sender.kind } : {}),
          }
        : {}),
      ...(subtitle ? { rawBody: body } : {}),
    };
    const { webUrl } = message;
    return {
      notification: { title, body: displayBody, imageUrl: androidImageUrl },
      android: {
        ...(leftMs ? { ttl: leftMs } : {}),
        notification: {
          sound: "default",
          defaultVibrateTimings: true,
          defaultSound: true,
          defaultLightSettings: true,
          imageUrl: androidImageUrl,
          tag,
          ...(sound ? { channelId: `akan.sound.${sound}` } : {}),
        },
      },
      fcmOptions: {},
      webpush: {
        notification: {
          title,
          body: displayBody,
          image: imageUrl,
          icon: sender?.avatarUrl ?? webIcon,
          badge: webBadge,
          tag,
          renotify: !!tag,
        },
        headers: { TTL: String(Math.min(webTtlSec, Math.ceil((leftMs ?? Infinity) / 1000))) },
        // The browser's worker opens a bare path on the host the person subscribed on, so only a named address goes here.
        // FCM replaces the message's data with this one for a browser instead of merging the two.
        ...(webUrl && webUrl !== url ? { data: { ...messageData, url: webUrl } } : {}),
      },
      ...(Object.keys(messageData).length ? { data: messageData } : {}),
    };
  }

  //? A letter is at most four bytes and FCM's payload holds the body up to four times, so no step takes more of it than it
  //? must.
  static #fitted(whole: PushNotificationMessage, payloadOf: (message: PushNotificationMessage) => object) {
    const bytesOf = (each: PushNotificationMessage) => Buffer.byteLength(JSON.stringify(payloadOf(each)));
    //? The address stands in FCM's payload three times, and a storage may sign one of 1,500 letters: the text goes first.
    const isCrowded = !!whole.imageUrl && bytesOf({ ...whole, body: "" }) > payloadMaxBytes - bodyMinBytes;
    const message = isCrowded ? { ...whole, imageUrl: undefined } : whole;
    let { body } = message;
    for (;;) {
      const fitted = { ...message, body };
      const excess = bytesOf(fitted) - payloadMaxBytes;
      const bodyChars = [...body].length;
      if (excess <= 0 || bodyChars <= 1) return fitted;
      body = PushNotificationServer.#cut(body, Math.max(1, bodyChars - Math.ceil(excess / 16)));
    }
  }

  //? One text for every device, so it leaves room for the longest of their tickets.
  static #longestOf(tickets: Map<string, string>) {
    return [...tickets.values()].reduce((a, b) => (a.length < b.length ? b : a), "");
  }

  #fittedForApple(message: PushNotificationMessage, tickets: Map<string, string>) {
    const resolved = PushNotificationServer.resolveMessage(message, this.#webOrigin());
    const ticket = PushNotificationServer.#longestOf(tickets);
    return PushNotificationServer.#fitted(resolved, (each) => ApnsClient.payloadOf({ ...each, ticket }));
  }

  static buildFcmPayload(message: PushNotificationMessage, options: FcmPayloadOption = {}) {
    const payloadOf = (each: PushNotificationMessage) => PushNotificationServer.#wholeFcmPayloadOf(each, options);
    return payloadOf(PushNotificationServer.#fitted(message, payloadOf));
  }

  //? Google draws neither buttons nor a group, so the app draws this one out of `data` alone, or the browser's worker, which
  //? has long drawn a push of `title` and `body` there. An older app shows nothing for one, so `sendEach` sends it none.
  static buildDrawnFcmPayload(
    message: PushNotificationMessage,
    { isBrowser, tickets, ...options }: FcmPayloadOption & { isBrowser: boolean; tickets?: Map<string, string> },
  ): FcmPayload {
    const payloadOf = (each: PushNotificationMessage): FcmPayload => {
      const whole = PushNotificationServer.#wholeFcmPayloadOf(each, options);
      const { buttons, group } = message;
      const { title, body, imageUrl: image } = whole.notification;
      if (!isBrowser) {
        const { ttl, notification } = whole.android;
        const { tag, channelId: channel } = notification;
        const drawn = JSON.stringify({ title, body, image, tag, channel, group, buttons });
        return { data: { ...whole.data, "akan.push": drawn }, android: { priority: "high" as const, ttl } };
      }
      const { notification, headers, data = whole.data } = whole.webpush;
      const drawn = {
        ...(notification.image ? { image: notification.image } : {}),
        ...(notification.icon ? { icon: notification.icon } : {}),
        ...(notification.badge ? { badge: notification.badge } : {}),
        ...(notification.tag ? { tag: notification.tag } : {}),
        title,
        body,
        ...(buttons ? { buttons } : {}),
      };
      const own = Object.entries(data ?? {}).filter(([key]) => !PushNotificationServer.#drawnKeys.has(key));
      return { data: { ...Object.fromEntries(own), ...drawn }, webpush: { headers } };
    };
    if (!tickets?.size) return payloadOf(PushNotificationServer.#fitted(message, payloadOf));
    const room = PushNotificationServer.#longestOf(tickets);
    const fitted = PushNotificationServer.#fitted(message, (each) => [payloadOf(each), pushButtonsPlace.ticket, room]);
    const dataOf = (token: string): Record<string, string> => {
      const ticket = tickets.get(token);
      return ticket ? { [pushButtonsPlace.ticket]: ticket } : {};
    };
    return { ...payloadOf(fitted), dataOf };
  }

  #webOrigin() {
    return getEnv().operationMode === "local" || !this.host ? null : `https://${this.host}`;
  }

  static #cut(text: string, maxChars: number) {
    const letters = [...text];
    return letters.length <= maxChars ? text : `${letters.slice(0, maxChars - 1).join("")}…`;
  }

  static clipped(message: PushNotificationMessage): PushNotificationMessage {
    const { title, subtitle, body, sender } = message;
    const cut = {
      title: PushNotificationServer.#cut(title, titleMaxChars),
      ...(subtitle ? { subtitle: PushNotificationServer.#cut(subtitle, titleMaxChars) } : {}),
      body: PushNotificationServer.#cut(body, bodyMaxChars),
      ...(sender ? { sender: { ...sender, name: PushNotificationServer.#cut(sender.name, titleMaxChars) } } : {}),
    };
    return { ...message, ...cut };
  }

  //? Apple's phones and the browsers group by themselves, or not at all, and never name `group`.
  static #drawnBy({ platform, draws }: PushTarget, buttons?: string, group?: string) {
    if (buttons && draws?.includes(`buttons:${buttons}`)) return platform === "web" ? "browser" : "app";
    return group && draws?.includes("group") ? "group" : "system";
  }

  /**
   * One send per device, batched, each through its token's provider. Never throws: a notification is best
   * effort, and the caller's own work must not fail because a push did. The returned `invalidTokens` are the
   * ones the caller has to stop storing.
   */
  async sendEach(targets: PushTarget[], fullMessage: PushNotificationMessage): Promise<PushSendResult> {
    //? An Android app from before the sounds makes the channel a push names, with the usual sound, and Android keeps that.
    const { hearing = [], deaf = [] } = Object.groupBy(targets, ({ provider, draws }) =>
      provider === "apns" || draws?.includes("sounds") ? "hearing" : "deaf",
    );
    if (!fullMessage.sound || !deaf.length) return await this.#sendEach(targets, fullMessage);
    const { sound: _, ...soundless } = fullMessage;
    return PushNotificationServer.#sumOf(
      await Promise.all([this.#sendEach(hearing, fullMessage), this.#sendEach(deaf, soundless)]),
    );
  }

  static #sumOf(results: PushSendResult[]): PushSendResult {
    return {
      successCount: results.reduce((sum, { successCount }) => sum + successCount, 0),
      failureCount: results.reduce((sum, { failureCount }) => sum + failureCount, 0),
      invalidTokens: results.flatMap(({ invalidTokens }) => invalidTokens),
    };
  }

  async #sendEach(targets: PushTarget[], fullMessage: PushNotificationMessage): Promise<PushSendResult> {
    const { buttons, ...plain } = PushNotificationServer.clipped(fullMessage);
    const parts = Map.groupBy(targets, (target) => PushNotificationServer.#drawnBy(target, buttons, plain.group));
    const results = await Promise.all(
      [...parts].map(async ([drawer, some]) => {
        if (drawer === "system") return await this.#sendMessage(some, plain);
        const [drawn, answering] = drawer === "group" ? [plain, []] : [{ ...plain, buttons }, some];
        const tickets = new Map(answering.flatMap(({ token, ticket }) => (ticket ? [[token, ticket] as const] : [])));
        const drawing = { isBrowser: drawer === "browser", tickets };
        return await this.#sendMessage(some, drawn, {
          tickets,
          fcmPayloadOf: (look) => PushNotificationServer.buildDrawnFcmPayload(drawn, { ...look, ...drawing }),
        });
      }),
    );
    return PushNotificationServer.#sumOf(results);
  }

  async #sendMessage(
    targets: PushTarget[],
    message: PushNotificationMessage,
    {
      tickets = new Map<string, string>(),
      fcmPayloadOf = (look: FcmPayloadOption): FcmPayload => PushNotificationServer.buildFcmPayload(message, look),
    } = {},
  ) {
    const { webIcon, webBadge } = this;
    let forApple: PushNotificationMessage | undefined;
    return await this.#sendAll(targets, {
      fcm: () => fcmPayloadOf({ origin: this.#webOrigin(), webIcon, webBadge }),
      apns: (client, token) => {
        forApple ??= this.#fittedForApple(message, tickets);
        return client.send(token, { ...forApple, ticket: tickets.get(token) });
      },
      tag: message.tag,
    });
  }

  /**
   * Wakes the apps of the phones among `targets` with `data` and shows nothing. Not for what has to arrive: a phone delivers it when it
   * sees fit, a few times an hour at most, and an iPhone not at all once its user swiped the app away.
   */
  async sendSilent(targets: PushTarget[], push: SilentPush): Promise<PushSendResult> {
    //? A browser shows a notice of its own for a push that brings none, and Apple and Google wake no desktop app.
    const phones = targets.filter(
      ({ provider, platform }) => PushNotificationServer.#phoneProviders.has(provider) && platform !== "web",
    );
    return await this.#sendAll(phones, {
      fcm: () => PushNotificationServer.silentFcmPayloadOf(push),
      apns: (client, token) => client.sendSilent(token, push),
      tag: push.tag,
    });
  }

  static silentFcmPayloadOf({ data, tag, expireAt }: SilentPush): FcmPayload {
    const ttl = expireAt && Math.max(1_000, expireAt.getTime() - Date.now());
    return {
      data,
      android: { priority: "normal", ...(ttl ? { ttl } : {}), ...(tag ? { collapseKey: tag } : {}) },
    };
  }

  async #sendAll(
    targets: PushTarget[],
    {
      fcm,
      apns,
      tag,
    }: { fcm: () => FcmPayload; apns: (client: ApnsClient, token: string) => Promise<ApnsResult>; tag?: string },
  ): Promise<PushSendResult> {
    const result: PushSendResult = { successCount: 0, failureCount: 0, invalidTokens: [] };
    if (PreviewMode.isOn()) {
      if (targets.length) this.logger.info(`Push skipped in a preview: ${targets.length} devices.`);
      return result;
    }
    if (SignalTestHarness.isRunning()) {
      if (targets.length) this.logger.debug(`Push suppressed in the signal-test harness: ${targets.length} devices.`);
      return { ...result, successCount: targets.length };
    }
    const fcmTokens = targets.filter(({ provider }) => provider === "fcm").map(({ token }) => token);
    const apnsTokens = targets.filter(({ provider }) => provider === "apns").map(({ token }) => token);
    const desktopNum = targets.length - fcmTokens.length - apnsTokens.length;
    if (desktopNum) {
      result.failureCount += desktopNum;
      this.logger.warn(`Skipped ${desktopNum} desktops: only NotificationService.push() reaches them.`);
    }
    await Promise.all([this.#sendFcm(fcmTokens, fcm, result, tag), this.#sendApns(apnsTokens, apns, result)]);
    if (targets.length)
      this.logger.info(
        `Pushed to ${result.successCount}/${targets.length} devices, ${result.invalidTokens.length} gone.`,
      );
    return result;
  }

  //? Only an iOS icon shows the number a push names; an Android launcher and a browser count the tray themselves.
  async sendBadge(targets: PushTarget[], badge: number): Promise<PushSendResult> {
    const result: PushSendResult = { successCount: 0, failureCount: 0, invalidTokens: [] };
    const apnsTokens = targets.filter(({ provider }) => provider === "apns").map(({ token }) => token);
    if (!apnsTokens.length || PreviewMode.isOn()) return result;
    if (SignalTestHarness.isRunning()) return { ...result, successCount: apnsTokens.length };
    await this.#sendApns(apnsTokens, (client, token) => client.sendBadge(token, badge), result);
    return result;
  }

  async #sendFcm(tokens: string[], payloadOf: () => FcmPayload, result: PushSendResult, tag?: string) {
    if (!tokens.length) return;
    const sender = this.#fcmSender;
    if (!sender) {
      result.failureCount += tokens.length;
      this.logger.warn(`Skipped ${tokens.length} FCM tokens: pushNoti.firebase is not configured.`);
      return;
    }
    const payload = payloadOf();
    const batches = Array.from({ length: Math.ceil(tokens.length / FcmClient.batchSize) }, (_, idx) =>
      tokens.slice(idx * FcmClient.batchSize, (idx + 1) * FcmClient.batchSize),
    );
    await Promise.all(
      batches.map(async (batch) => {
        const responses = await this.#fcmClient.send(sender, batch, payload, tag);
        const { goneTokens, failureCounts, reasons } = PushNotificationServer.classifyFcmBatch(batch, responses);
        const successNum = responses.filter(({ success }) => success).length;
        result.successCount += successNum;
        result.failureCount += batch.length - successNum;
        result.invalidTokens.push(...goneTokens);
        this.#warnFailures("FCM", failureCounts, batch.length, reasons);
      }),
    );
  }

  async #sendApns(
    tokens: string[],
    send: (client: ApnsClient, token: string) => Promise<ApnsResult>,
    result: PushSendResult,
  ) {
    if (!tokens.length) return;
    const client = this.#apnsClient;
    if (!client) {
      result.failureCount += tokens.length;
      this.logger.warn(`Skipped ${tokens.length} APNs tokens: pushNoti.apns is not configured.`);
      return;
    }
    const responses = await Promise.all(tokens.map((token) => send(client, token)));
    const failureCounts = new Map<string, number>();
    responses.forEach((response, idx) => {
      if (response.ok) {
        result.successCount += 1;
        return;
      }
      result.failureCount += 1;
      const token = tokens[idx];
      if (token && ApnsClient.isGone(response, this.apns?.environment)) result.invalidTokens.push(token);
      else {
        const key = `${response.status} ${response.reason}`;
        failureCounts.set(key, (failureCounts.get(key) ?? 0) + 1);
      }
    });
    this.#warnFailures("APNs", failureCounts, tokens.length);
  }
}
