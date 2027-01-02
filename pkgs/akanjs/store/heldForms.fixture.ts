import { resetEnvCache } from "akanjs/base";
import { fileUploadContract } from "akanjs/common";
import { ConstantRegistry, type ProtoFile, via } from "akanjs/constant";
import type { SerializedSignal } from "akanjs/signal";
import { until } from "../test/until";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("heldforms");
const { CookiePage } = await import("../client/cookiePage.fixture");
const { registerClientRuntime } = await import("../client/clientRuntime");
const { personOf } = await import("../client/sessionIdentity");
const { followTabAccount, initAuth, resetAuth, setAuth, setCookie } = await import("../client/cookie");

const ScanInput = via((f) => ({ url: f(String), status: f(String) }));
const ScanObject = via(ScanInput, () => ({}));
const ScanLight = via(ScanObject, ["url", "status"] as const, () => ({}));
const Scan = via(ScanObject, ScanLight, () => ({}));
ConstantRegistry.buildModel(
  "heldScan",
  ScanInput,
  ScanObject,
  Scan,
  ScanLight,
  via(Scan, () => ({})),
  {},
);

//* Nothing is required, so a form that lost its record could be saved as a new one.
const PaperInput = via((f) => ({
  title: f(String, { default: "" }),
  body: f(String, { default: "" }),
  scan: f(Scan).optional(),
}));
const PaperObject = via(PaperInput, () => ({}));
const PaperLight = via(PaperObject, ["title"] as const, () => ({}));
export const Paper = via(PaperObject, PaperLight, () => ({}));
const paperConstant = ConstantRegistry.buildModel(
  "heldPaper",
  PaperInput,
  PaperObject,
  Paper,
  PaperLight,
  via(Paper, () => ({})),
  {},
);
const serializedSignal: SerializedSignal = { prefix: "heldPaper", endpoint: {}, slice: { "": { args: [] } } };

export interface PaperForm {
  id?: string | null;
  title: string;
  body: string;
  scan: ProtoFile | null;
}
export interface PaperState {
  heldPaper: { id: string } | null;
  heldPaperForm: PaperForm;
  heldPaperModal: string | null;
  heldPaperFormDraft: { key: string; pending: object | null } | null;
  heldPaperFormUploading: object;
  greeting: string;
}
interface Call {
  key: string;
  as: string;
  args: unknown[];
  answer: () => void;
  refuse: () => void;
}

export const STORED = "a".repeat(24);
export const OTHER = "b".repeat(24);
const scanOf = (id: string) => ({ id, url: `/f/${id}`, status: "active" }) as unknown as ProtoFile;
let issued = 0;
export const tokenWith = (claims: object) => {
  issued += 1;
  const payload = { jti: issued, exp: Date.now() / 1000 + 3_600, ...claims };
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
};
export const tokenOf = (id: string, claims: object = {}) => tokenWith({ self: { id }, ...claims });

/** A tab whose server answers as the test lets it. */
export class Desk {
  readonly page: InstanceType<typeof CookiePage>;
  readonly calls: Call[] = [];
  readonly instance = {
    jwt: null as string | null,
    handler: {
      [fileUploadContract.handlerKey]: () => this.#call("upload", [], () => [scanOf("c".repeat(24))]),
    },
  };
  moves = 0;
  isOpen = false;
  storedTitle = "stored";
  storedAt = "2026-12-31";
  #isClosed = false;
  readonly #unfollow: () => void;
  readonly #store: StoreInstance;

  constructor(jwt: string, onAuth?: (desk: Desk) => void, kept: [key: string, value: string][] = []) {
    this.page = new CookiePage(jwt);
    for (const [key, value] of kept) window.localStorage.setItem(key, value);
    resetEnvCache();
    if (onAuth)
      //? `initAuth` announces whoever is there at the start.
      window.addEventListener("akan:auth", () => this.isOpen && onAuth(this));
    const setJwt = (token: string | null) => {
      this.instance.jwt = token || null;
    };
    registerClientRuntime({ fetch: { instance: this.instance, setJwt } });
    initAuth();
    this.#unfollow = followTabAccount(() => {
      this.moves += 1;
    });
    const signal = stubSignal("heldPaper", paperConstant, serializedSignal);
    const record = (id: string, data: object = {}) =>
      new Paper({ id, title: this.storedTitle, updatedAt: new Date(this.storedAt), ...data } as never);
    Object.assign(signal.fetch, {
      serializedSignal: { heldScan: { endpoint: { addFiles: { fileUpload: true } } } },
      instance: this.instance,
      heldPaper: (id: string) => this.#call("read", [id], () => record(id)),
      createHeldPaper: (data: object) => this.#call("create", [data], () => record(OTHER, data)),
      updateHeldPaper: (id: string, data: object, policy?: { changed: string[] }) =>
        this.#call("update", [id, data, policy?.changed], () => record(id, data)),
    });
    class HeldPaperStore extends store(signal, () => ({ greeting: "" })) {
      async signIn(jwt: string, page: { jwt: string }, carry: (form: PaperForm) => object) {
        const { heldPaperForm } = this.get() as unknown as PaperState;
        await Bun.sleep(0);
        page.jwt = jwt;
        setAuth({});
        this.set({ greeting: "signed in", ...carry(heldPaperForm) });
      }
    }
    StoreRegistry.register(HeldPaperStore);
    this.#store = new StoreInstance(StoreRegistry.merge(`heldPaperRoot${issued}`, HeldPaperStore));
  }

  #call<Answer>(key: string, args: unknown[], answerOf: () => Answer) {
    return new Promise<Answer>((resolve, reject) => {
      const answer = () => {
        resolve(answerOf());
      };
      const refuse = () => {
        reject(new Error("the server is restarting"));
      };
      this.calls.push({ key, as: this.person(), args, answer, refuse });
    });
  }
  person() {
    const claims = this.instance.jwt ?? this.page.jwt;
    if (!claims) return "nobody";
    const named = JSON.parse(Buffer.from(claims.split(".")[1] ?? "", "base64url").toString()) as {
      self?: { id: string };
      sub?: string;
    };
    return named.self?.id ?? named.sub ?? "nobody";
  }
  run(action: string, ...args: unknown[]) {
    return this.#store.do[`${action}`]?.(...args) as Promise<void>;
  }
  set(state: object | ((state: PaperState) => void)) {
    this.#store.set(state as never);
  }
  get state() {
    return this.#store.get() as unknown as PaperState;
  }
  get form() {
    const { id, title, body, scan } = this.state.heldPaperForm;
    return { id: id || null, title, body, scan: scan?.id ?? null };
  }
  get isChanged() {
    return this.#store.hasChangedForm();
  }
  type(body: string) {
    void this.run("setBodyOnHeldPaper", body);
  }
  async settle(how: "answer" | "refuse" = "answer") {
    for (;;) {
      await Bun.sleep(0);
      if (!this.calls.length) return;
      for (const call of this.calls.splice(0)) call[how]();
    }
  }
  async edit(id = STORED, option: object = {}) {
    const opening = this.run("editHeldPaper", id, option);
    await this.settle();
    await opening;
  }
  /** What a save of the open form sends. */
  async saved() {
    const saving = this.run("submitHeldPaper");
    await Bun.sleep(0);
    const sent = this.calls.map(({ key, as, args }) => ({ key, as, args }));
    await this.settle();
    await saving;
    return sent;
  }
  /** What the kept drafts hold, whoever's they are. */
  drafts() {
    return this.kept().map(([, body]) => body);
  }
  /** The same with whose they are. */
  kept() {
    this.#store.flushDrafts();
    const names = { anon: "visitors", ...Object.fromEntries(["ann", "bob"].map((id) => [personOf(tokenOf(id)), id])) };
    return this.stored()
      .filter(([key]) => key.startsWith("akan.draft.heldforms."))
      .map(([key, raw]) => {
        const mark = key.split(".")[3] ?? "";
        return [names[mark as "anon"] ?? "others", (JSON.parse(raw) as { form: { body: string } }).form.body];
      });
  }
  stored() {
    const { localStorage: kept } = window;
    return Array.from({ length: kept.length }, (_, at) => kept.key(at) ?? "").map((key): [string, string] => [
      key,
      kept.getItem(key) ?? "",
    ]);
  }
  /** Closes the page, and opens another that the browser shows to whoever `jwt` names. */
  reopened(jwt: string) {
    this.kept();
    const stored = this.stored();
    this[Symbol.dispose]();
    return new Desk(jwt, undefined, stored);
  }
  [Symbol.dispose]() {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#unfollow();
    this.page.leave();
  }
}

export type Move = (desk: Desk) => unknown;
export const signsIn =
  (token: () => string): Move =>
  (desk) => {
    desk.page.jwt = token();
    setAuth({});
  };
export const inAnotherTab =
  (token: () => string): Move =>
  async (desk) => {
    const { moves } = desk;
    if (!token()) setCookie("akan.sign-outs.heldforms", "1");
    desk.page.renewInAnotherTab(token());
    await until(() => desk.moves > moves, 5_000, 1);
  };
export const bobSignsIn = signsIn(() => tokenOf("bob"));
export const signsOut: Move = (desk) => {
  desk.page.jwt = "";
  resetAuth();
};
export const sessionEnds: Move = (desk) => {
  desk.page.jwt = "";
  resetAuth({ sessionEnded: true });
};
