import { decodeJwtPayload, readSessionToken, websocketCredentialContract } from "akanjs/common";
import { SessionCookie } from "akanjs/fetch";
import { CookieJar } from "../common/cookieJar";
import type { SessionKind, WalkPerson } from "./sessionWalkPlan.fixture";

export interface WalkRequest {
  path: string;
  cookie: string;
  bearer: string | null;
  body: { as?: WalkPerson };
}
export interface WalkAnswer {
  status: number;
  body: unknown;
  setCookies: string[];
}
export interface WalkFrame {
  key: string;
  data: unknown[];
  subscribe?: boolean;
  token?: number;
}
interface Session {
  as: WalkPerson;
  isLive: boolean;
}
interface Room {
  key: string;
  owner: string;
  token?: number;
}

/** One socket at the server, with the credential it judges the rooms by. */
export class HeldSocket {
  readonly rooms = new Map<string, Room>();
  #bearer: string | null = null;
  #cancelExpiry = () => undefined as void;

  constructor(
    private readonly server: WalkServer,
    private cookie: string,
    readonly answer: (frame: object) => void,
    readonly end: (code: number, reason: string) => void,
  ) {
    this.#watchExpiry();
  }

  get token() {
    return this.#bearer ?? readSessionToken(CookieJar.parse(this.cookie)).token ?? null;
  }

  take(frame: WalkFrame) {
    if (frame.key === "__ping") return this.answer({ type: "pong" });
    if (frame.key === "__auth") return this.#authenticate(frame);
    const roomId = [frame.key, ...frame.data].join("-");
    if (!frame.subscribe) {
      this.rooms.delete(roomId);
      return this.answer({ type: "sub", roomId, requestRoomId: roomId, subscribe: false });
    }
    const { token } = frame;
    if (!this.#mayJoin(frame.key, String(frame.data[0] ?? "")))
      return this.answer({
        error: "base.error.forbidden",
        statusCode: 403,
        key: frame.key,
        requestRoomId: roomId,
        token,
      });
    this.rooms.set(roomId, { key: frame.key, owner: String(frame.data[0] ?? ""), token });
    this.answer({ type: "sub", roomId, requestRoomId: roomId, subscribe: true, token });
  }

  close() {
    this.#cancelExpiry();
    this.rooms.clear();
  }

  #authenticate({ data, token }: WalkFrame) {
    this.#bearer = (data[0] as string | null) || null;
    if (!this.#bearer) this.cookie = "";
    this.#watchExpiry();
    const revokedRooms = [...this.rooms].filter(([, { key, owner }]) => !this.#mayJoin(key, owner)).map(([id]) => id);
    for (const roomId of revokedRooms) this.rooms.delete(roomId);
    this.answer({ type: "auth", revokedRooms, token });
  }

  #mayJoin(key: string, owner: string) {
    return key === "news" || this.server.accountOf(this.token) === owner;
  }

  #watchExpiry() {
    this.#cancelExpiry();
    const endsAt = this.token ? websocketCredentialContract.expiresAtOf(this.token) : null;
    if (endsAt === null || endsAt <= this.server.now()) return;
    this.#cancelExpiry = this.server.after(endsAt - this.server.now(), () =>
      this.end(websocketCredentialContract.expiredCode, websocketCredentialContract.expiredReason),
    );
  }
}

/** The one server of a walk: its sessions, the tokens it minted, and the sockets it holds. */
export class WalkServer {
  readonly #sessions = new Map<string, Session>();
  readonly #minted = new Set<string>();
  readonly sockets = new Set<HeldSocket>();
  asked = 0;

  constructor(
    readonly now: () => number,
    readonly after: (ms: number, run: () => void) => () => void,
    private readonly walk: { kind: SessionKind; renews: string; lifeMs: number },
  ) {}

  get #hasCookies() {
    return this.walk.kind === "cookie" || this.walk.kind === "both";
  }

  mint(sid: string): string {
    const session = this.#sessions.get(sid) as Session;
    const iat = Math.floor(this.now() / 1000);
    const claims = {
      appName: "sessionWalk",
      environment: "testing",
      self: { id: session.as, nickname: `${session.as}${this.#minted.size}` },
      selfSid: sid,
      jti: this.#minted.size,
      iat,
      exp: iat + this.walk.lifeMs / 1000,
    };
    const jwt = `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s${this.#minted.size}`;
    this.#minted.add(jwt);
    return jwt;
  }

  begin(as: WalkPerson): string {
    const sid = `sid${this.#sessions.size}`;
    this.#sessions.set(sid, { as, isLive: true });
    return this.mint(sid);
  }

  accountOf(jwt: string | null): string | null {
    const session = this.#sessionOf(jwt);
    const endsAt = jwt ? websocketCredentialContract.expiresAtOf(jwt) : 0;
    return session?.isLive && (endsAt ?? 0) > this.now() ? session.as : null;
  }

  revoke(isMeant: (sid: string, session: Session) => boolean) {
    for (const [sid, session] of this.#sessions) if (isMeant(sid, session)) session.isLive = false;
    for (const socket of this.sockets) {
      const sid = this.#sidOf(socket.token);
      if (sid && isMeant(sid, this.#sessions.get(sid) as Session))
        socket.end(websocketCredentialContract.expiredCode, websocketCredentialContract.revokedReason);
    }
  }

  publish() {
    for (const socket of this.sockets)
      for (const [roomId, { key, owner }] of socket.rooms)
        socket.answer({ type: "pub", roomId, data: key === "news" ? "news" : owner });
  }

  answer({ path, cookie, bearer, body }: WalkRequest): WalkAnswer {
    this.asked += 1;
    const token = bearer ?? readSessionToken(CookieJar.parse(cookie)).token ?? null;
    const as = this.accountOf(token);
    switch (path) {
      case "/page":
      case "/__rsc":
        return this.#render(token);
      case "/whoami":
      case "/mine":
      case "/save":
        return { status: 200, body: as, setCookies: [] };
      case "/signIn":
        return this.#issue(this.begin(body.as as WalkPerson));
      case "/signOut": {
        const sid = this.#sidOf(token);
        if (sid) this.revoke((each) => each === sid);
        return { status: 200, body: { jwt: null }, setCookies: this.#hasCookies ? SessionCookie.expire() : [] };
      }
      case "/renew": {
        const sid = this.#sidOf(token);
        if (sid && this.#sessions.get(sid)?.isLive) return this.#issue(this.mint(sid));
        const refusal = { error: "shared.error.expiredRefreshToken", code: "expiredRefreshToken", statusCode: 401 };
        return { status: 401, body: refusal, setCookies: this.#hasCookies ? SessionCookie.expire() : [] };
      }
      default:
        return { status: 404, body: { error: "base.error.notFound", statusCode: 404 }, setCookies: [] };
    }
  }

  //? What `option.setSessionRefresh` does: a page asked for with an ended or ending token is drawn with a new one.
  #render(token: string | null): WalkAnswer {
    const endsAt = token ? (websocketCredentialContract.expiresAtOf(token) ?? 0) : 0;
    const isDue = this.#hasCookies && this.walk.renews !== "page" && !!token && endsAt - this.now() < 30_000;
    const sid = isDue ? this.#sidOf(token) : null;
    const renewed = sid && this.#sessions.get(sid)?.isLive ? this.mint(sid) : null;
    const setCookies = renewed ? SessionCookie.issue(renewed) : sid ? SessionCookie.expire() : [];
    return { status: 200, body: this.accountOf(renewed ?? token), setCookies };
  }

  #issue(jwt: string): WalkAnswer {
    if (!this.#hasCookies) return { status: 200, body: { jwt }, setCookies: [] };
    return { status: 200, body: { jwt: this.walk.kind === "both" ? jwt : null }, setCookies: SessionCookie.issue(jwt) };
  }

  #sessionOf(jwt: string | null) {
    const sid = this.#sidOf(jwt);
    return sid ? this.#sessions.get(sid) : undefined;
  }

  #sidOf(jwt: string | null): string | null {
    if (!jwt || !this.#minted.has(jwt)) return null;
    return decodeJwtPayload<{ selfSid: string }>(jwt).selfSid;
  }
}
