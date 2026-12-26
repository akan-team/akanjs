import { generateKeyPairSync } from "node:crypto";
import { CompactSign, exportJWK, SignJWT } from "jose";
import { StandInAppStore } from "./appleReceipt.fixture";
import { StandInGooglePlay } from "./googlePlay.fixture";

interface AppleNotice {
  transaction?: object | null;
  renewal?: object;
  data?: object;
  payload?: object;
}

/** The calls the App Store and Google's Pub/Sub make when a sale changes, signed with keys made here. */
export class StandInNotifications {
  static readonly #certsUrl = "https://www.googleapis.com/oauth2/v3/certs";
  static readonly #google = generateKeyPairSync("rsa", { modulusLength: 2048 });
  static readonly #stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
  readonly appStore = new StandInAppStore();
  readonly play = new StandInGooglePlay();
  readonly push = {
    audience: "https://example.com/api/purchase/storeChanged",
    serviceAccount: "push@stand-in.iam.gserviceaccount.com",
  };
  /** How often Google was asked for its keys. */
  keysAsked = 0;
  areKeysAway = false;

  readonly fetch = async (request: Request): Promise<Response> => {
    if (request.url !== StandInNotifications.#certsUrl) return await this.play.fetch(request);
    this.keysAsked += 1;
    if (this.areKeysAway) return new Response("", { status: 503 });
    const key = await exportJWK(StandInNotifications.#google.publicKey);
    return Response.json({ keys: [{ ...key, kid: "stand-in", alg: "RS256", use: "sig" }] });
  };

  /** `transaction: null` is a notification without a sale. */
  async apple(notificationType: string, notice: AppleNotice = {}) {
    return this.request({ signedPayload: await this.applePayload(notificationType, notice) });
  }
  async applePayload(notificationType: string, { transaction = {}, renewal, data, payload }: AppleNotice = {}) {
    const { environment = "Production" } = { ...transaction } as { environment?: string };
    return await this.#signApple({
      notificationType,
      notificationUUID: crypto.randomUUID(),
      version: "2.0",
      signedDate: Date.now(),
      data: {
        bundleId: "com.example.app",
        environment,
        ...(transaction && { signedTransactionInfo: await this.appStore.sign(transaction) }),
        ...(renewal && {
          signedRenewalInfo: await this.#signApple({
            originalTransactionId: "2000000001",
            signedDate: Date.now(),
            ...renewal,
          }),
        }),
        ...data,
      },
      ...payload,
    });
  }

  async google(
    notification: object,
    { claims = {}, kid = "stand-in", isForged = false }: { claims?: object; kid?: string; isForged?: boolean } = {},
  ) {
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      iss: "https://accounts.google.com",
      aud: this.push.audience,
      email: this.push.serviceAccount,
      email_verified: true,
      sub: "113774264463038321964",
      iat: now,
      exp: now + 3600,
      ...claims,
    })
      .setProtectedHeader({ alg: "RS256", kid, typ: "JWT" })
      .sign((isForged ? StandInNotifications.#stranger : StandInNotifications.#google).privateKey);
    const said = {
      version: "1.0",
      packageName: this.play.packageName,
      eventTimeMillis: String(Date.now()),
      ...notification,
    };
    const message = { data: Buffer.from(JSON.stringify(said)).toString("base64"), messageId: "136969346945" };
    const body = { message, subscription: "projects/stand-in/subscriptions/play" };
    return this.request(body, { authorization: `Bearer ${token}` });
  }

  request(body: unknown, headers: { [name: string]: string } = {}) {
    return new Request(this.push.audience, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  async #signApple(payload: object) {
    const { leaf, authority, root } = this.appStore;
    return await new CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
      .setProtectedHeader({ alg: "ES256", x5c: [leaf, authority, root].map(({ der }) => der.toString("base64")) })
      .sign(leaf.privateKey);
  }
}
