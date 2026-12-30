import "../../test/registerDom";
import { jest, spyOn } from "bun:test";
import { Logger } from "akanjs/common";
import { act, Activity, createContext, type ReactNode, startTransition, Suspense, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { pageActivityContext } from "../../client/csrTypes";
import { openSeqIn } from "../../store/openSeq";
import { nameOf } from "../../test/ui/accessible";
import { gestures } from "../../test/ui/gestures";
import { l, setTestEnv } from "../testHelpers.fixture";
import {
  type FormPlan,
  isRow,
  type PlanButton,
  planButtons,
  type PlanField,
  type PlanMove,
  type PlanPage,
  type PlanValue,
  type Row,
  rows,
} from "./formPlan.fixture";
import { blank, type Fields, FormJudge, isNewPage, isSame } from "./formPlanModel.fixture";
import {
  fieldsOf,
  firstFieldsOf,
  fullOf,
  heldOf,
  heldSeeds,
  idOf,
  newValueOf,
  PlanKind,
  planModel,
  typedOf,
  type Visit,
  wireOf,
} from "./formPlanRecords.fixture";
import { PlanServer } from "./formPlanServer.fixture";

const appName = "formplans";
const slice = { refName: planModel, sliceName: planModel, argLength: 0 };
/** From when a form, the submit button and the draft have all followed what was last typed. */
const buttonMs = 150;
const draftMs = 450;
const filePollMs = 3_000;
const dayMs = 24 * 60 * 60 * 1000;
const daysSince = (at: string | number) => Math.round((Date.now() - new Date(at).getTime()) / dayMs);
const typedFields = ["title", "memo", "note", "count", "score", "day", "leftOn"] as const;

const load = async () => {
  const { registerClientRuntime, resetAuth, setAuth } = await import("akanjs/client");
  const { DraftStore, st, store, StoreRegistry } = await import("akanjs/store");
  const { Field } = await import("../Field");
  const { default: EditModal } = await import("./EditModal");
  const { default: EditWrapper } = await import("./EditWrapper");
  const { default: NewWrapper } = await import("./NewWrapper");
  const { default: LoadEdit } = await import("../Load/Edit");
  return {
    registerClientRuntime,
    resetAuth,
    setAuth,
    st: st as unknown as {
      do: Record<string, (...args: unknown[]) => Promise<void> | void>;
      use: { planVisitForm: () => Visit };
      get: () => Record<string, unknown>;
      set: (state: Record<string, unknown>) => void;
    },
    store,
    DraftStore,
    StoreRegistry,
    Field,
    EditModal,
    EditWrapper,
    NewWrapper,
    LoadEdit,
  };
};

interface MountedPage {
  key: number;
  page: PlanPage;
  payload?: Promise<object>;
}

const PathContext = createContext("/");
/** Named one by one, as a new form otherwise begins with what the last page of one had. */
const { day: _day, code: _code, ...everyField } = blank;
const canPress = (button: HTMLButtonElement) => !button.disabled && button.getAttribute("aria-disabled") !== "true";
const isInFront = (el: Element) =>
  !el.closest("[style*='display: none'], [style*='visibility: hidden'], [data-leaving], [inert]");
const differenceOf = (what: string, seen: Fields, expected: Fields) => {
  const wrong = (Object.keys(expected) as (keyof Fields)[]).filter((field) => !isSame(seen[field], expected[field]));
  const told = wrong.map((field) => `${field} ${JSON.stringify(seen[field])}, not ${JSON.stringify(expected[field])}`);
  return told.length ? `${what} ${told.join("; ")}` : null;
};
const typeInto = (control: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  const proto = control instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  control.focus();
  control.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true }));
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(control, text);
  //? React listens for `input` only where the document has `oninput`; happy-dom's has none, so it reads at a key up.
  for (const type of ["input", "keyup"]) control.dispatchEvent(new Event(type, { bubbles: true }));
};
const jwtOf = (person: string) =>
  `x.${Buffer.from(JSON.stringify({ appName, environment: "testing", id: person })).toString("base64url")}.y`;

/** An app with the pages of one model, that a plan is carried out in and a judge watches. */
export class FormApp {
  /** Plans that ended without a verdict. */
  unjudged = 0;
  #plan: FormPlan = { opensOn: "book", signedIn: false, moves: [] };
  #judge = new FormJudge(this.#plan);
  #server = new PlanServer(this.#judge);
  #pages: MountedPage[] = [];
  #pageKey = 0;
  #isAnswerDue = false;
  /** Whether another page has come since the store was made, and how many forms it had opened before. */
  #hasMoved = false;
  #opensBefore = 0;
  #root: Root | null = null;
  #container: HTMLElement | null = null;
  #untouched: Record<string, unknown> | null = null;
  #seen = { opening: {}, now: {}, isUploading: false, isEditorShown: false, at: 0 } as {
    opening: unknown;
    now: unknown;
    isUploading: boolean;
    isEditorShown: boolean;
    at: number;
  };

  //? A save that is refused, or a page that cannot be read, tells of itself in the console, and many plans have one.
  readonly #quiet = [
    ...(["error", "warn"] as const).map((level) => spyOn(Logger, level).mockImplementation(() => undefined)),
    spyOn(console, "error").mockImplementation(() => undefined),
  ];

  private constructor(private readonly modules: Awaited<ReturnType<typeof load>>) {}

  static async load() {
    jest.useFakeTimers();
    setTestEnv(appName);
    const modules = await load();
    let sent: string | null = null;
    modules.registerClientRuntime({
      usePage: () => ({ path: useContext(PathContext), lang: "en", l }),
      fetch: {
        sortKeyMap: new Map([[planModel, ["latest"]]]),
        instance: {
          get jwt() {
            return sent;
          },
        },
        setJwt: (jwt: string | null) => {
          sent = jwt;
        },
      },
      msg: new Proxy({}, { get: () => () => undefined }),
    } as never);
    return new FormApp(modules);
  }

  close() {
    for (const spy of this.#quiet) spy.mockRestore();
    jest.useRealTimers();
  }

  get #do() {
    return this.modules.st.do;
  }
  get #form() {
    return this.modules.st.get().planVisitForm as Visit | undefined;
  }
  get #draftKey() {
    return (this.modules.st.get().planVisitFormDraft as { key: string } | null)?.key;
  }

  async #act(run: () => unknown) {
    await act(async () => {
      await run();
      await jest.advanceTimersByTimeAsync(0);
    });
    if (this.#form) this.#judge.codeOf(this.#form.code);
    this.#noteChange();
  }

  /** Lets the clock run, stopping where an answer falls due so that what it leads to is drawn before the next. */
  async #pass(ms: number) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const step = Math.min(end - Date.now(), 50, ...this.#server.waits);
      await this.#act(() => jest.advanceTimersByTimeAsync(step));
      await this.#drawAnswer();
    }
  }

  #Form = () => {
    const { Field, st } = this.modules;
    const form = st.use.planVisitForm();
    const setters = st.do;
    return (
      <div data-form="">
        <Field.Text label="title" value={form.title} onChange={setters.setTitleOnPlanVisit} />
        <Field.TextArea label="memo" nullable value={form.memo} onChange={setters.setMemoOnPlanVisit} />
        <Field.Text label="note" value={form.note} onChange={setters.setNoteOnPlanVisit} />
        <i>{`${form.note.length} letters`}</i>
        <Field.Number label="count" value={form.count} onChange={setters.setCountOnPlanVisit} />
        <Field.Number label="score" nullable value={form.score} onChange={setters.setScoreOnPlanVisit} />
        <Field.Date label="day" value={form.day} onChange={setters.setDayOnPlanVisit} />
        <Field.Date label="leftOn" nullable value={form.leftOn} onChange={setters.setLeftOnOnPlanVisit} />
        <Field.ToggleSelect label="kind" items={PlanKind} value={form.kind} onChange={setters.setKindOnPlanVisit} />
        <Field.Switch label="isOpen" value={form.isOpen} onChange={setters.setIsOpenOnPlanVisit} />
      </div>
    );
  };

  #View = ({ page, payload }: Omit<MountedPage, "key">) => {
    const { NewWrapper, EditWrapper, EditModal, LoadEdit } = this.modules;
    const Form = this.#Form;
    const submitOption = { refuseOverwrite: !!this.#plan.refusesOverwrite };
    if (page === "away") return <p>away</p>;
    if (page === "sent")
      return (
        <EditModal slice={slice as never} type="form">
          <Form />
        </EditModal>
      );
    if (page !== "book")
      return (
        <LoadEdit
          slice={slice as never}
          type="form"
          edit={(isRow(page) ? payload : heldSeeds[page]) as never}
          submitOption={submitOption}
          error={<p>failed</p>}
        >
          <Form />
        </LoadEdit>
      );
    return (
      <>
        {planButtons.map((by) => (
          <NewWrapper key={by} slice={slice as never} namespace={by} partial={heldSeeds[by]}>
            <b id={`new-${by}`}>{by}</b>
          </NewWrapper>
        ))}
        <EditModal slice={slice as never}>
          <Form />
        </EditModal>
        {rows.map((row) => (
          <div key={row}>
            <EditWrapper slice={slice as never} modelId={idOf(row)}>
              <b id={`edit-${row}`}>{row}</b>
            </EditWrapper>
            <EditModal slice={slice as never} id={idOf(row)} submitOption={submitOption}>
              <Form />
            </EditModal>
          </div>
        ))}
      </>
    );
  };

  #screen(): ReactNode {
    const View = this.#View;
    const { keepsPages, keepsPlace } = this.#plan;
    const drawn = keepsPages ? this.#pages : this.#pages.slice(-1);
    return drawn.map(({ key, page, payload }, idx) => {
      const under = drawn.length - 1 - idx;
      const activity = under === 0 ? "current" : under === 1 && keepsPages === "live" ? "prev" : "hidden";
      return (
        <Activity key={keepsPlace && !keepsPages ? "page" : key} mode={activity === "hidden" ? "hidden" : "visible"}>
          <PathContext.Provider value={`/${page}`}>
            <pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
              <div inert={activity !== "current"}>
                <Suspense>
                  <View page={page} payload={payload} />
                </Suspense>
              </div>
            </pageActivityContext.Provider>
          </PathContext.Provider>
        </Activity>
      );
    });
  }

  /** Asks for a row's page. One asked for again stays as it is until its answer is there. */
  #ask(row: Row) {
    const { page } = this.#judge;
    const payload = this.#server
      .read(row, (stored) => this.#judge.readPage(page, stored && { row, stored }))
      .then((stored) => ({ refName: planModel, planVisitObj: wireOf(row, stored), planVisitViewAt: new Date() }));
    payload.catch(() => undefined);
    return payload;
  }

  async #draw() {
    await this.#act(() => this.#root?.render(this.#screen()));
  }

  #push(page: PlanPage) {
    this.#hasMoved = this.#pages.length > 0;
    this.#pages = [
      ...this.#pages,
      { key: ++this.#pageKey, page, ...(isRow(page) ? { payload: this.#ask(page) } : {}) },
    ];
  }

  async #blur() {
    await this.#act(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  }

  async #visit(page: PlanPage) {
    await this.#blur();
    this.#judge.visit(page);
    this.#push(page);
    await this.#draw();
  }

  async #back() {
    const to = this.#pages.at(-2);
    if (!to) return;
    await this.#blur();
    this.#judge.back();
    this.#hasMoved = true;
    this.#pages = this.#pages.slice(0, -1);
    if (!this.#plan.keepsPages && isRow(to.page))
      this.#pages = this.#pages.with(-1, { ...to, payload: this.#ask(to.page) });
    await this.#draw();
  }

  async #send(by: PlanButton) {
    await this.#blur();
    this.#judge.send(by, { isWritten: Date.now() - this.#seen.at > draftMs });
    this.#push("sent");
    await this.#act(() => {
      void this.#do.newPlanVisit({ ...heldOf(everyField), ...heldSeeds[by] });
      this.#root?.render(this.#screen());
    });
  }

  async #refresh() {
    const front = this.#pages.at(-1);
    if (!front) return;
    if (!isRow(front.page)) {
      this.#judge.fill();
      this.#pages = this.#pages.with(-1, { ...front });
      return await this.#draw();
    }
    void this.#ask(front.page).then(
      (payload) => {
        const read = { payload: Promise.resolve(payload) };
        this.#pages = this.#pages.map((each) => (each.key === front.key ? { ...each, ...read } : each));
        this.#isAnswerDue = true;
      },
      () => undefined,
    );
    await this.#act(() => undefined);
    await this.#drawAnswer();
  }
  async #drawAnswer() {
    if (!this.#isAnswerDue) return;
    this.#isAnswerDue = false;
    await this.#act(() => startTransition(() => this.#root?.render(this.#screen())));
  }

  get #editor() {
    const [editor, ...more] = [...document.querySelectorAll("[data-form]")].filter(isInFront);
    if (more.length) throw new Error(`${more.length + 1} editors on screen`);
    return editor ?? null;
  }
  #control(field: PlanField) {
    const controls = this.#editor?.querySelectorAll<HTMLInputElement>("input, textarea") ?? [];
    return [...controls].find((each) => nameOf(each).toLowerCase().startsWith(field.toLowerCase())) ?? null;
  }
  #button(...words: string[]) {
    const buttons = [...document.querySelectorAll("button")].filter(isInFront);
    return buttons.find((each) => words.some((word) => each.textContent.includes(word))) ?? null;
  }
  get #submit() {
    return this.#button("base.createModel", "base.updateModel");
  }

  async #type(field: PlanField, to: PlanValue) {
    const { opening } = this.#judge;
    if (!opening) return;
    const value = typedOf(field, to, opening.base);
    const isTyped = typedFields.some((each) => each === field);
    const isPressed = field === "kind" || field === "isOpen";
    if (isSame(opening.now[field], value)) return;
    //? No field for a date empties a required one.
    if (field === "day" && value === "unset") return;
    this.#judge.type(field, value);
    if (isTyped) {
      const control = this.#control(field);
      if (!control) throw new Error(`no control for ${field}`);
      await this.#act(() => typeInto(control, value === null ? "" : String(value)));
    } else if (isPressed) {
      const choices = [...(this.#editor?.querySelectorAll("button") ?? [])];
      const press =
        field === "isOpen"
          ? this.#editor?.querySelector("[role=switch]")
          : choices.find((each) => each.textContent.includes(String(value)));
      if (!press) throw new Error(`no control for ${field}`);
      await this.#act(() => gestures.press(press));
    } else {
      const setter = `set${field.charAt(0).toUpperCase()}${field.slice(1)}OnPlanVisit`;
      await this.#act(() => this.#do[setter](heldOf({ [field]: value })[field]));
    }
  }

  async #upload(field: "photo" | "photos") {
    this.#server.uploads = field;
    const upload = this.#do[field === "photo" ? "uploadPhotoOnPlanVisit" : "uploadPhotosOnPlanVisit"];
    await this.#act(() => void Promise.resolve(upload([new File(["a"], "a.png")])).catch(() => undefined));
  }

  async #save(isPressedTwice: boolean): Promise<string | null> {
    const button = this.#submit;
    if (!button || !canPress(button)) return null;
    const { requests, next } = this.#server;
    const before = requests.length;
    //? Answered at once, the second press is one of its own.
    const isTwice = isPressedTwice && next.ms > 0;
    const save = this.#judge.isSubmittable ? this.#judge.save() : null;
    this.#server.save = save;
    await this.#act(() => gestures.press(button));
    if (isTwice) await this.#act(() => button.isConnected && !button.disabled && button.click());
    this.#server.save = null;
    const [request, ...more] = requests.slice(before);
    if (!save) return request ? `saved a form that is not ready: ${JSON.stringify(request)}` : null;
    if (!request) return "the button was enabled and nothing was sent";
    if (more.length) return `one press sent ${more.length + 1} requests`;
    const { row, base } = save.opening;
    if (request.row !== row) return `saved ${request.row}, not ${row}`;
    const { changed, sent } = request;
    if (changed) {
      const unnamed = save.changed.filter(
        (field) => !isSame(base[field], save.sent[field]) && !changed.includes(field),
      );
      if (unnamed.length) return `changed ${unnamed.join()} and did not name it`;
      const untouched = changed.filter((field) => !save.changed.includes(field));
      if (untouched.length) return `named ${untouched.join()}, which nobody changed`;
    }
    return differenceOf("sent", sent, save.sent);
  }

  /** What a form in another tab of the browser keeps under the same key once its title is typed. */
  async #typeInOtherTab(serial: number) {
    const isStillWriting = Date.now() - Math.max(this.#seen.at, this.#server.uploadedAt + filePollMs) < draftMs;
    const key = this.#draftKey;
    const raw = key && localStorage.getItem(key);
    if (!raw || isStillWriting) return null;
    const title = `title ${serial}`;
    if (!this.#judge.typeInOtherTab(title)) return "keeps a draft that nobody typed";
    const record = JSON.parse(raw) as { form: object; changed?: string[] };
    const changed = record.changed && [...new Set([...record.changed, "title"])];
    const written = { ...record, savedAt: new Date(), form: { ...record.form, title }, changed };
    localStorage.setItem(key, JSON.stringify(written));
    return null;
  }

  async #changeByOthers(row: Row, field: PlanField, serial: number) {
    const stored = this.#judge.store(row, { [field]: newValueOf(field, serial) });
    await this.#act(() => this.#do.setPlanVisit(fullOf(row, stored)));
  }

  async #session(person: "ann" | "ben" | null, { isEnd = false } = {}) {
    if (person) this.#judge.person = person;
    else this.#judge.signOut({ isEnd });
    const { setAuth, resetAuth } = this.modules;
    await this.#act(() => (person ? setAuth({ jwt: jwtOf(person) }) : resetAuth({ sessionEnded: isEnd })));
    await this.#visit("away");
  }

  async #makeInForm(move: PlanMove): Promise<string | null> {
    if (move.does === "type") await this.#type(move.field, move.to);
    if (move.does === "upload") await this.#upload(move.field);
    if (move.does === "save") return await this.#save(!!move.twice);
    if (move.does === "otherTab") return await this.#typeInOtherTab(move.to);
    if (move.does === "cancel") {
      const close = document.querySelector("[role=dialog]:not([data-leaving]) button[aria-label='base.close']");
      if (!close) return null;
      this.#judge.cancel();
      await this.#act(() => gestures.press(close));
    }
    if (move.does === "restore" || move.does === "discard") {
      const words = move.does === "restore" ? ["base.draftRestore"] : ["base.draftDiscard", "base.draftStartOver"];
      const button = this.#button(...words);
      if (!button || !canPress(button)) return null;
      this.#judge[move.does]();
      await this.#act(() => gestures.press(button));
    }
    return null;
  }

  async #make(move: PlanMove): Promise<string | null> {
    const judge = this.#judge;
    this.#server.next = {
      answer: ("answer" in move && move.answer) || "ok",
      ms: ("ms" in move && move.ms) || 0,
    };
    const { page } = judge.page;
    if (move.does === "new" || move.does === "edit") {
      if (page !== "book" || judge.isEditorShown || (move.does === "new" && judge.isShown)) return null;
      const id = move.does === "new" ? `new-${move.by}` : `edit-${move.row}`;
      const button = [...document.querySelectorAll(`#${id}`)].find(isInFront);
      if (!button) return "no button to open a form with";
      if (move.does === "edit") judge.askEdit(move.row);
      else judge.openNew(move.by, move.by === "seeded" ? "new:seeded" : "new:book");
      await this.#act(() => gestures.press(button));
    } else if (move.does === "visit") {
      if (move.page !== page) await this.#visit(move.page);
    } else if (move.does === "back") await this.#back();
    else if (move.does === "send") {
      if (page !== "sent") await this.#send(move.by);
    } else if (move.does === "refresh") {
      if (!isRow(page) || judge.page.payload) await this.#refresh();
    } else if (move.does === "others") await this.#changeByOthers(move.row, move.field, move.to);
    else if (move.does === "signIn") await this.#session(move.who);
    else if (move.does === "signOut") await this.#session(null);
    else if (move.does === "sessionEnds") await this.#session(null, { isEnd: true });
    else if (move.does === "reload") await this.#reload(move.days);
    else if (judge.isEditorShown) return await this.#makeInForm(move);
    return null;
  }

  async #leave() {
    await this.#act(() => window.dispatchEvent(new Event("pagehide")));
    await this.#act(() => this.#root?.unmount());
    this.#container?.remove();
    this.#server.hangUp();
    this.modules.st.set({ planVisitFormDraft: null });
    await this.#act(() => this.#do.resetPlanVisit());
    //? What the page left behind still waits for, an upload's next look at its file among it, ends with the page.
    jest.clearAllTimers();
  }

  #arrive() {
    const { store, StoreRegistry, st } = this.modules;
    class PlanStore extends store(this.#server.signal, () => ({})) {}
    StoreRegistry.register(PlanStore);
    StoreRegistry.build(StoreRegistry.merge("formPlanRoot", PlanStore));
    this.#untouched ??= Object.fromEntries(Object.entries(st.get()).filter(([key]) => /planVisit/i.test(key)));
    st.set({ ...this.#untouched });
    this.#opensBefore = openSeqIn(st as never, planModel).form - this.#judge.opens;
    this.#container = document.createElement("div");
    document.body.appendChild(this.#container);
    this.#root = createRoot(this.#container);
  }

  async #reload(days = 0) {
    const { page } = this.#judge.page;
    await this.#leave();
    await jest.advanceTimersByTimeAsync(days * dayMs);
    await this.modules.DraftStore.sweep();
    this.#arrive();
    this.#judge.reload();
    this.#pages = [];
    this.#push(page);
    await this.#draw();
  }

  /** Notes when what the form holds last moved, from which the button and the draft each take their time. */
  #noteChange() {
    const { opening, isUploading, isEditorShown } = this.#judge;
    const { at, ...seen } = this.#seen;
    const now = { opening, now: opening?.now, isUploading, isEditorShown };
    const isStill = (Object.keys(now) as (keyof typeof now)[]).every((key) => seen[key] === now[key]);
    if (!isStill) this.#seen = { ...now, at: Date.now() };
  }

  /**
   * Another page left open what this one shows, or took its form away. The judge gives no verdict from there on: it
   * judges what a form holds and what a draft keeps, and leaves out which editor opens when pages change.
   */
  get #isOpenedOtherwise() {
    const { isEditorShown, opens } = this.#judge;
    const opened = openSeqIn(this.modules.st as never, planModel).form - this.#opensBefore;
    return this.#hasMoved && (opened !== opens || !!this.#editor !== isEditorShown || this.#isFilledFromUnder);
  }
  /** As many forms were opened as the judge knows of, but the last by the page under the one in front, which is live. */
  get #isFilledFromUnder() {
    const [page = "away", { DraftStore }] = [this.#pages.at(-2)?.page, this.modules];
    if (this.#plan.keepsPages !== "live" || this.#judge.isFormOf(page) || !(isRow(page) || isNewPage(page)))
      return false;
    const scope = isRow(page)
      ? DraftStore.editScope(idOf(page))
      : DraftStore.newScope({ seed: heldSeeds[page], modal: "edit", sliceName: planModel, routePath: `/${page}` });
    return !!this.#draftKey?.endsWith(`.${planModel}.${scope}`);
  }
  get #verdict() {
    return this.#judge.isUndecided || this.#isOpenedOtherwise ? "none" : (this.#fault ?? "fine");
  }
  #told(when: string, verdict: string) {
    if (verdict !== "none") return `${when}: ${verdict}`;
    this.unjudged += 1;
    return null;
  }

  get #fault(): string | null {
    const { page, isEditorShown, opening, isSubmittable, drafts } = this.#judge;
    const editor = this.#editor;
    if (!!editor !== isEditorShown)
      return `${editor ? "an" : "no"} editor on ${page.page}, where ${isEditorShown ? "the" : "no"} one of ${opening?.row ?? "a new visit"} belongs`;
    const stillMs = Date.now() - Math.max(this.#seen.at, this.#server.askedAt);
    if (editor && opening) {
      const { now, offered, restored } = opening;
      const wrong = this.#form && differenceOf("shows", fieldsOf(this.#form), now);
      if (wrong) return wrong;
      for (const field of typedFields) {
        const seen = this.#control(field)?.value ?? "none";
        const expected = now[field] === null || now[field] === "unset" ? "" : String(now[field]);
        if (seen !== expected) return `draws ${field} "${seen}", not "${expected}"`;
      }
      if (!!this.#button("base.draftRestore") !== !!offered) return offered ? "offers no draft" : "offers a draft";
      if (!!this.#button("base.draftStartOver") !== !!restored)
        return restored ? "does not say it brought a draft back" : "says it brought a draft back";
      const [draft, bar] = [offered ?? restored, this.#button("base.draftRestore", "base.draftStartOver")];
      const days = Number(/(\d+) days/.exec(bar?.parentElement?.textContent ?? "")?.[1] ?? 0);
      const daysKept = draft ? daysSince(draft.at) : 0;
      if (days !== daysKept) return `says that its draft is ${days} days old, not ${daysKept}`;
      const button = this.#submit;
      if (stillMs > buttonMs && button?.disabled === isSubmittable)
        return `the button is ${isSubmittable ? "disabled" : "enabled"}`;
    }
    if (stillMs <= draftMs) return null;
    const place = `akan.draft.${appName}.${this.modules.DraftStore.identity()}.`;
    const kept = Object.keys(localStorage).filter((key) => key.startsWith(place));
    if (kept.length !== drafts.length)
      return `keeps ${kept.length} drafts, not ${drafts.length} (${drafts.map(({ key }) => key).join()})`;
    const ages = kept.map((key) =>
      daysSince((JSON.parse(localStorage.getItem(key) ?? "") as { savedAt: string }).savedAt),
    );
    const typed = drafts.map(({ at }) => daysSince(at));
    return isSame(ages.sort(), typed.sort()) ? null : `keeps drafts of ${ages.join()} days, not of ${typed.join()}`;
  }

  async #begin(plan: FormPlan) {
    this.#plan = plan;
    this.#judge = new FormJudge(plan);
    this.#server = new PlanServer(this.#judge);
    for (const row of rows) this.#judge.store(row, firstFieldsOf(row));
    localStorage.clear();
    await this.#act(() => this.modules.resetAuth());
    localStorage.clear();
    if (plan.signedIn) {
      this.#judge.person = "ann";
      await this.#act(() => this.modules.setAuth({ jwt: jwtOf("ann") }));
    }
    this.#arrive();
    this.#pages = [];
    await this.#visit(plan.opensOn);
  }

  /** What went otherwise than the judge expects, or null once the plan is carried out or gets no verdict. */
  async faultOf(plan: FormPlan): Promise<string | null> {
    try {
      await this.#begin(plan);
      for (const [idx, move] of plan.moves.entries()) {
        await this.#pass(move.after);
        const before = this.#verdict;
        if (before !== "fine") return this.#told(`before move ${idx + 1}`, before);
        const made = (await this.#make(move)) ?? this.#verdict;
        if (made !== "fine") return this.#told(`move ${idx + 1} (${move.does})`, made);
      }
      for (let left = 2; left > 0; left--) {
        await this.#pass(2 * draftMs);
        const last = this.#verdict;
        if (last !== "fine") return this.#told("at the end", last);
      }
      return null;
    } catch (error) {
      return `threw ${error instanceof Error ? error.stack : String(error)}`;
    } finally {
      await this.#leave();
    }
  }
}
