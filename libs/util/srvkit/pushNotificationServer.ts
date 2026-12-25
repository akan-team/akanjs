import { adapt } from "akanjs/service";

import type { ModulesOptions } from "../lib/option";
import { ApnsClient, type ApnsCredentials, type ApnsResult } from "./apnsClient";
import { FcmClient, type FcmPayload, type FcmSender, type FcmSendResponse } from "./fcmClient";
import { PreviewMode } from "./previewMode";
import type {
  MessageOptions,
  PushNotificationMessage,
  PushNotificationSender,
  PushSendResult,
  PushTarget,
  SilentPush,
} from "./pushNotificationServer.type";
import { SignalTestHarness } from "./signalTestHarness";

export type { PushNotificationMessage, PushNotificationSender, PushTarget, SilentPush };

type FirebaseAdmin = typeof import("firebase-admin");

let firebaseLoad: Promise<FirebaseAdmin> | null = null;

async function loadFirebase(): Promise<FirebaseAdmin> {
  firebaseLoad ??= import("firebase-admin").then((mod) => {
    const loaded = mod as unknown as { default?: FirebaseAdmin } & FirebaseAdmin;
    return loaded.default ?? loaded;
  });
  return await firebaseLoad;
}

// Apple and Google refuse a payload over 4 KB, and FCM's names each text twice; no screen shows more than this of it.
const bodyMaxChars = 500;
const titleMaxChars = 100;
const fcmMaxBytes = 4_096;

const webTtlSec = 86_400;

// FCM answers with one of these when the device has uninstalled the app or cleared its site data.
const goneTokenCodes = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];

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

export class PushNotificationServer extends adapt("pushNotificationServer", ({ env }) => ({
  firebase: env((env: ModulesOptions) => env.pushNoti?.firebase),
  apns: env((env: ModulesOptions) => env.pushNoti?.apns),
  webIcon: env((env: ModulesOptions) => env.pushNoti?.webIcon),
  webBadge: env((env: ModulesOptions) => env.pushNoti?.webBadge),
})) {
  #apnsClient: ApnsClient | null = null;
  readonly #fcmClient = new FcmClient();

  static classifyFcmBatch(batch: string[], responses: FcmSendResponse[]) {
    const isPayloadAccepted = responses.some(({ success }) => success);
    const goneTokens: string[] = [];
    const failureCounts = new Map<string, number>();
    responses.forEach(({ error }, idx) => {
      if (!error) return;
      const token = batch[idx];
      const isGone = goneTokenCodes.includes(error.code) || (isPayloadAccepted && error.code === ambiguousTokenCode);
      if (token && isGone) goneTokens.push(token);
      else failureCounts.set(error.code, (failureCounts.get(error.code) ?? 0) + 1);
    });
    return { goneTokens, failureCounts };
  }

  #warnFailures(provider: string, failureCounts: Map<string, number>, batchSize: number) {
    if (!failureCounts.size) return;
    const failedNum = [...failureCounts.values()].reduce((sum, count) => sum + count, 0);
    const summary = [...failureCounts].map(([key, count]) => `${key} x${count}`).join(", ");
    this.logger.warn(`${provider} push failed for ${failedNum}/${batchSize} tokens: ${summary}`);
  }

  override async onInit() {
    if (SignalTestHarness.isRunning()) return;
    if (this.apns) this.#apnsClient = new ApnsClient(this.apns);
    if (!this.firebase) return;
    const admin = await loadFirebase();
    if (admin.apps.length === 0) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: this.firebase.project_id,
          clientEmail: this.firebase.client_email,
          privateKey: this.firebase.private_key.replace(/\\n/g, "\n"),
        }),
      });
    }
  }

  override async onDestroy() {
    this.#apnsClient?.close();
  }

  /**
   * The FCM payload shared by every Android and web target. `data` carries the deep link, the badge count and the
   * sender because the browser service worker and the native click bridge both read them from there, and a `data`
   * value must be a string.
   *
   * `webpush.notification` keys are passed verbatim to `showNotification`, so the image key is `image` — not the
   * `imageUrl` the other platform blocks use — and `tag` is what makes a second notification for the same
   * conversation replace the first instead of stacking.
   */
  static #wholeFcmPayloadOf(message: PushNotificationMessage, icons: { webIcon?: string; webBadge?: string }) {
    const { title, subtitle, imageUrl, url, tag, badge, expireAt, sender, data } = message;
    const leadIn = subtitle ?? sender?.name;
    const body = leadIn ? [leadIn, message.body].filter(Boolean).join(": ") : message.body;
    const leftMs = expireAt && Math.max(1_000, expireAt.getTime() - Date.now());
    const messageData = {
      ...(data ?? {}),
      ...(url ? { url } : {}),
      ...(tag ? { tag } : {}),
      ...(badge !== undefined ? { badgeCount: `${badge}` } : {}),
      ...(sender ? { senderName: sender.name } : {}),
      ...(sender?.avatarUrl ? { senderAvatarUrl: sender.avatarUrl } : {}),
    };
    const android: MessageOptions["android"] = {
      ...(leftMs ? { ttl: leftMs } : {}),
      notification: {
        sound: "default",
        defaultVibrateTimings: true,
        defaultSound: true,
        defaultLightSettings: true,
        imageUrl,
        tag,
      },
    };
    return {
      notification: { title, body, imageUrl },
      android,
      fcmOptions: {},
      webpush: {
        notification: {
          title,
          body,
          image: imageUrl,
          icon: sender?.avatarUrl ?? icons.webIcon,
          badge: icons.webBadge,
          tag,
          renotify: !!tag,
        },
        headers: { TTL: String(leftMs ? Math.min(webTtlSec, Math.ceil(leftMs / 1000)) : webTtlSec) },
      },
      ...(Object.keys(messageData).length ? { data: messageData } : {}),
    };
  }

  //? A letter is at most four bytes and FCM's payload holds the body twice, so no step takes more of it than it must.
  static fcmPayloadOf(message: PushNotificationMessage, icons: { webIcon?: string; webBadge?: string } = {}) {
    let { body } = message;
    for (;;) {
      const payload = PushNotificationServer.#wholeFcmPayloadOf({ ...message, body }, icons);
      const excess = Buffer.byteLength(JSON.stringify(payload)) - fcmMaxBytes;
      const bodyChars = [...body].length;
      if (excess <= 0 || bodyChars <= 1) return payload;
      body = PushNotificationServer.#cut(body, Math.max(1, bodyChars - Math.ceil(excess / 8)));
    }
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

  /**
   * One send per device, batched, each through its token's provider. Never throws: a notification is best
   * effort, and the caller's own work must not fail because a push did. The returned `invalidTokens` are the
   * ones the caller has to stop storing.
   */
  async sendEach(targets: PushTarget[], fullMessage: PushNotificationMessage): Promise<PushSendResult> {
    const message = PushNotificationServer.clipped(fullMessage);
    return await this.#sendAll(targets, {
      fcm: () => PushNotificationServer.fcmPayloadOf(message, this),
      apns: (client, token) => client.send(token, message),
      tag: message.tag,
    });
  }

  /**
   * Wakes the apps on `targets` with `data` and shows nothing. Not for what has to arrive: a phone delivers it when it
   * sees fit, a few times an hour at most, and an iPhone not at all once its user swiped the app away.
   */
  async sendSilent(targets: PushTarget[], push: SilentPush): Promise<PushSendResult> {
    //? A browser shows a notice of its own for a push that brings none.
    const phones = targets.filter(({ platform }) => platform !== "web");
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
    await Promise.all([
      this.#sendFcm(fcmTokens, fcm, result, tag),
      this.#sendApns(apnsTokens, apns, result),
    ]);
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
    if (!this.firebase) {
      result.failureCount += tokens.length;
      this.logger.warn(`Skipped ${tokens.length} FCM tokens: pushNoti.firebase is not configured.`);
      return;
    }
    const payload = payloadOf();
    const admin = await loadFirebase();
    const sender: FcmSender = {
      sendEachForMulticast: async (multicast) => await admin.messaging().sendEachForMulticast(multicast),
    };
    const batches = Array.from({ length: Math.ceil(tokens.length / FcmClient.batchSize) }, (_, idx) =>
      tokens.slice(idx * FcmClient.batchSize, (idx + 1) * FcmClient.batchSize),
    );
    await Promise.all(
      batches.map(async (batch) => {
        const responses = await this.#fcmClient.send(sender, batch, payload, tag);
        const { goneTokens, failureCounts } = PushNotificationServer.classifyFcmBatch(batch, responses);
        const successNum = responses.filter(({ success }) => success).length;
        result.successCount += successNum;
        result.failureCount += batch.length - successNum;
        result.invalidTokens.push(...goneTokens);
        this.#warnFailures("FCM", failureCounts, batch.length);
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
      if (token && ApnsClient.isGone(response)) result.invalidTokens.push(token);
      else {
        const key = `${response.status} ${response.reason}`;
        failureCounts.set(key, (failureCounts.get(key) ?? 0) + 1);
      }
    });
    this.#warnFailures("APNs", failureCounts, tokens.length);
  }
}
