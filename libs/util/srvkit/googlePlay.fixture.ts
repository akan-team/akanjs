import { generateKeyPairSync } from "node:crypto";
import { jwtVerify } from "jose";

interface Purchase {
  kind: "productsv2" | "subscriptionsv2";
  body: Record<string, unknown>;
}

/** Google's sign-in and its Play Developer API for one app, with a service account whose key is made here. */
export class StandInGooglePlay {
  static readonly #tokenUrl = "https://oauth2.googleapis.com/token";
  static readonly #scope = "https://www.googleapis.com/auth/androidpublisher";
  static readonly #keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  readonly packageName = "com.example.app";
  readonly account = {
    client_email: "play@stand-in.iam.gserviceaccount.com",
    private_key: StandInGooglePlay.#keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
  readonly purchases = new Map<string, Purchase>();
  /** What was asked, without the tokens: `POST products/coins_100:consume`. */
  readonly asked: string[] = [];
  /** Answers instead of the API, or lets a request through with `undefined`. */
  answerInstead: (request: Request) => Response | undefined = () => undefined;
  #accessToken = "";

  sell(token: string, body: object = {}) {
    this.purchases.set(token, {
      kind: "productsv2",
      body: {
        kind: "androidpublisher#productPurchaseV2",
        productLineItem: [
          {
            productId: "coins_100",
            productOfferDetails: { quantity: 1, consumptionState: "CONSUMPTION_STATE_YET_TO_BE_CONSUMED" },
          },
        ],
        purchaseStateContext: { purchaseState: "PURCHASED" },
        orderId: "GPA.0000-0000-0000-00001",
        purchaseCompletionTime: "2026-09-21T14:13:20Z",
        acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
        ...body,
      },
    });
  }
  subscribe(token: string, body: object = {}, expiryTime = new Date(Date.now() + 86_400_000).toISOString()) {
    this.purchases.set(token, {
      kind: "subscriptionsv2",
      body: {
        kind: "androidpublisher#subscriptionPurchaseV2",
        startTime: "2026-09-21T14:13:20Z",
        subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
        acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
        lineItems: [{ productId: "monthly", expiryTime }],
        ...body,
      },
    });
  }
  /** Ends the access token given out, as Google does when it takes a key back. */
  forget() {
    this.#accessToken = "";
  }
  readonly fetch = async (request: Request): Promise<Response> => {
    if (request.url === StandInGooglePlay.#tokenUrl) return await this.#signIn(request);
    const { host, pathname } = new URL(request.url);
    const [, kind = "", rest = ""] =
      /^\/androidpublisher\/v3\/applications\/com\.example\.app\/purchases\/(\w+)\/(.+)$/.exec(pathname) ?? [];
    if (host !== "androidpublisher.googleapis.com") return this.#error(404, "notFound");
    const [, productId, path = "", act] = /^(?:([^/]+)\/)?tokens\/([^:]+)(?::(\w+))?$/.exec(rest) ?? [];
    this.asked.push([request.method, [kind, productId].filter(Boolean).join("/") + (act ? `:${act}` : "")].join(" "));
    const instead = this.answerInstead(request);
    if (instead) return instead;
    if (!this.#accessToken || request.headers.get("authorization") !== `Bearer ${this.#accessToken}`)
      return this.#error(401, "authError");
    const purchase = this.purchases.get(decodeURIComponent(path));
    if (!act) return purchase?.kind === kind ? Response.json(purchase.body) : this.#error(404, "purchaseTokenNotFound");
    if (request.method !== "POST" || purchase?.kind !== `${kind}v2`) return this.#error(404, "purchaseTokenNotFound");
    return this.#settle(purchase.body, String(productId), act);
  };
  #settle(body: Record<string, unknown>, productId: string, act: string) {
    const items = (body.productLineItem ?? body.lineItems) as {
      productId: string;
      expiryTime?: string;
      productOfferDetails?: { consumptionState: string };
    }[];
    const held = items.find(({ expiryTime }) => Date.parse(expiryTime ?? "") > Date.now()) ?? items[0];
    const details = held?.productOfferDetails;
    const done = "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED";
    const isDone =
      act === "consume"
        ? details?.consumptionState === "CONSUMPTION_STATE_CONSUMED"
        : body.acknowledgementState === done;
    if (held?.productId !== productId || isDone) return this.#error(400, "invalidPurchaseState");
    if (act === "consume" && details) details.consumptionState = "CONSUMPTION_STATE_CONSUMED";
    body.acknowledgementState = done;
    return new Response(null, { status: 204 });
  }
  async #signIn(request: Request) {
    this.asked.push("sign in");
    const form = new URLSearchParams(await request.text());
    try {
      if (form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer") throw new TypeError("grant_type");
      const { payload } = await jwtVerify(form.get("assertion") ?? "", StandInGooglePlay.#keys.publicKey, {
        algorithms: ["RS256"],
        issuer: this.account.client_email,
        audience: StandInGooglePlay.#tokenUrl,
        requiredClaims: ["iat", "exp"],
        maxTokenAge: "1h",
      });
      if (payload.scope !== StandInGooglePlay.#scope) throw new TypeError("scope");
    } catch {
      return Response.json({ error: "invalid_grant", error_description: "Invalid JWT Signature." }, { status: 400 });
    }
    this.#accessToken = `stand-in-${crypto.randomUUID()}`;
    return Response.json({ access_token: this.#accessToken, expires_in: 3599, token_type: "Bearer" });
  }
  #error(code: number, reason: string) {
    return Response.json({ error: { code, message: reason, errors: [{ reason }] } }, { status: code });
  }
}
