import { stableStringify } from "../../common/stableHash";
import {
  type FormPlan,
  isRow,
  type Person,
  type PlanAnswer,
  type PlanButton,
  type PlanField,
  planFields,
  type PlanPage,
  type Row,
} from "./formPlan.fixture";

export type Fields = Record<PlanField | "code", unknown>;
export interface Stored {
  fields: Fields;
  version: number;
}

const draftFields = [...planFields.filter((field) => field !== "pin"), "code"] as (keyof Fields)[];
export const isSame = (one: unknown, other: unknown) => stableStringify(one ?? null) === stableStringify(other ?? null);
const movedBetween = (before: Fields, after: Fields) =>
  planFields.filter((field) => !isSame(before[field], after[field]));

export const blank: Fields = {
  title: "",
  memo: null,
  note: "",
  count: 0,
  score: null,
  day: "unset",
  leftOn: null,
  kind: "visit",
  isOpen: false,
  tags: [],
  stay: { city: "Seoul", nights: 1 },
  stops: [],
  place: null,
  photo: null,
  photos: [],
  pin: null,
  code: null,
};
/** What each button and page names of a new form. The days alone are that one form's. */
export const seeds: Record<PlanButton | "new" | "dayNew", Partial<Fields>> = {
  plain: {},
  seeded: { title: "Seeded", count: 5 },
  dated: { day: "2026-07-01", leftOn: "2026-07-02" },
  new: { memo: "From the page" },
  dayNew: { day: "2026-08-01" },
};
const newPages = ["new", "dayNew"] as const;
export const isNewPage = (page: string): page is (typeof newPages)[number] =>
  (newPages as readonly string[]).includes(page);
const datesOf = ({ day, leftOn }: Partial<Fields>) => ({ ...(day ? { day } : {}), ...(leftOn ? { leftOn } : {}) });

/** What a draft holds: the form a new one was, but for the days its button named and nobody moved, or what was changed. */
interface Kept {
  values: Partial<Fields>;
  leftOut: PlanField[];
  origin: Partial<Fields>;
  version: number | null;
  /** Nobody of this tab where another one wrote it. */
  by: Opening | null;
  at: number;
}
/** After so long the draft of what was typed is written. */
export const draftMs = 450;
/** How long a draft is kept after somebody last typed into it. */
const keptMs = 7 * 24 * 60 * 60 * 1000;

const holdsMore = ({ values }: Kept, sent: Fields) =>
  draftFields.some((field) => field in values && !isSame(values[field], sent[field]));

interface Opening {
  row: Row | null;
  person: Person | null;
  /** Nothing where no draft is kept, as of a form that an action opened. */
  key: string | null;
  version: number | null;
  /** The form as it opened, and as it must show now. */
  base: Fields;
  now: Fields;
  seedDates: PlanField[];
  restored: Kept | null;
  offered: Kept | null;
  /** Named by a save even where the value is back at the one it opened with. */
  written: Set<PlanField>;
  unanswered: Set<PlanField>;
  isTouched?: true;
  /** What was typed here since took the place of another tab's, unless it was taken back before it was written. */
  isOverOther?: true;
}

export interface Save {
  opening: Opening;
  sent: Fields;
  /** What an update must name; nothing for a new record. */
  changed: PlanField[];
  /** The draft that the form had by then, which a save that succeeds takes along. */
  kept: Kept | null;
  offered: Kept | null;
  opens: number;
}
const isSavedWith = (kept: Kept, { opening, sent, kept: before }: Save) =>
  kept === before ||
  (kept.by === opening && !holdsMore(kept, sent) && movedBetween(sent, opening.now).every((field) => field === "pin"));

interface Upload {
  opening: Opening;
  field: "photo" | "photos";
}

export interface PageState {
  page: PlanPage;
  payload: { row: Row; stored: Stored } | null;
  filled: string | null;
  /** The form it showed as another page came, and how many had been asked for by then. */
  left: { opening: Opening; opens: number } | null;
}

/**
 * What a person may expect of the forms of one model. Nothing they typed goes while they have neither saved it, thrown
 * it away nor signed out; a save carries what the form shows, and names what they changed; a form never shows a value of
 * another person or of another record.
 */
export class FormJudge {
  readonly #records = new Map<string, Stored>();
  person: Person | null = null;
  opening: Opening | null = null;
  isShown = false;
  loading: { row: Row; opens: number } | null = null;
  readonly pages: PageState[] = [];
  readonly #drafts = new Map<string, Kept>();
  readonly #saving: Save[] = [];
  #uploads: Upload[] = [];
  /** How many forms have been opened. */
  opens = 0;
  #account: Person | null = null;
  #hasSignedOut = false;
  /** Whether a draft is there depends on more than a person sees: the milliseconds, or a save that fails later on. */
  isUndecided = false;

  constructor(private readonly plan: Pick<FormPlan, "keepsPages" | "keepsPlace" | "resets">) {}

  recordOf(row: string): Stored {
    const record = this.#records.get(row);
    if (!record) throw new Error(`no record of ${row}`);
    return record;
  }

  store(row: string, fields: Partial<Fields>): Stored {
    const { fields: held, version } = this.#records.get(row) ?? { fields: blank, version: 0 };
    const record = { fields: { ...held, ...fields }, version: version + 1 };
    this.#records.set(row, record);
    return record;
  }

  get page() {
    return this.pages.at(-1) as PageState;
  }

  get isUploading() {
    return this.#uploads.some(({ opening }) => opening === this.opening);
  }

  /** The editor on screen, which the page in front draws. */
  get isEditorShown() {
    const { opening, page } = this;
    if (!this.isShown || !opening || (this.loading && this.loading.row !== opening.row)) return false;
    if (isRow(page.page) && !page.payload) return false;
    return page.page === "book" || (isRow(page.page) ? opening.row === page.page : opening.row === null);
  }

  /** Whether the form that is open now is the one that a page fills by itself. */
  isFormOf(page: PlanPage) {
    return !!this.opening?.key?.endsWith(isRow(page) ? `|id:${page}` : `|new:${page}`);
  }

  get isSubmittable() {
    if (!this.opening || this.isUploading) return false;
    const { title, count, day, stay, stops } = this.opening.now;
    const isStay = (each: unknown) => !!(each as { city: string }).city;
    return (
      !!title && count !== null && day !== "unset" && day !== null && isStay(stay) && (stops as unknown[]).every(isStay)
    );
  }

  /** The drafts that the person of now has, each with when it was last typed into. */
  get drafts() {
    return [...this.#drafts].flatMap(([key, { at }]) => (key.startsWith(this.#keyOf("")) ? [{ key, at }] : []));
  }

  #keyOf(scope: string) {
    return `${this.person ?? "anon"}|${scope}`;
  }

  #reconcile() {
    if (!this.person && !this.#hasSignedOut) return;
    const last = this.#account;
    if (last && (last !== this.person || this.#hasSignedOut))
      for (const key of [...this.#drafts.keys()]) if (key.startsWith(`${last}|`)) this.#drafts.delete(key);
    this.#account = this.person;
    this.#hasSignedOut = false;
  }

  #open(opening: Omit<Opening, "person" | "now" | "restored" | "offered" | "written" | "unanswered">) {
    if (opening.key) this.#reconcile();
    const opened: Opening = {
      ...opening,
      person: this.person,
      now: opening.base,
      restored: null,
      offered: null,
      written: new Set(),
      unanswered: new Set(),
    };
    this.opening = opened;
    const kept = opened.key && this.#drafts.get(opened.key);
    if (!opened.key || !kept) return;
    const saves = this.#saving.filter((save) => save.opening.key === opened.key);
    if (saves.length) {
      //? No draft is shown during a save, so what was typed since is out of sight of the form that opens now.
      this.isUndecided ||= !!kept.by && saves.every((save) => kept !== save.kept && holdsMore(kept, save.sent));
      return;
    }
    const merged = { ...opened.base, ...kept.values };
    if (draftFields.every((field) => isSame(merged[field], opened.base[field]))) this.#drafts.delete(opened.key);
    else if (opened.row === null || kept.version === opened.version) this.#restore(opened, kept);
    else opened.offered = kept;
  }

  #restore(opening: Opening, kept: Kept) {
    const before = opening.now;
    opening.now = { ...before, ...kept.values };
    for (const field of movedBetween(before, opening.now)) opening.written.add(field);
    opening.restored = kept;
    opening.offered = null;
  }

  openNew(by: keyof typeof seeds, scope: string | null) {
    const seed = seeds[by];
    this.opens += 1;
    this.#open({
      row: null,
      key: scope && this.#keyOf(scope),
      version: null,
      base: { ...blank, ...seed },
      seedDates: Object.keys(datesOf(seed)) as PlanField[],
    });
    this.isShown = true;
    this.loading = null;
  }

  /** The code its model gave the form, which the judge only learns by reading it. */
  codeOf(code: unknown) {
    const { opening } = this;
    if (!opening || opening.base.code !== null || (opening.restored && isSame(opening.now.code, code))) return;
    opening.base = { ...opening.base, code };
    if (opening.now.code !== null) return;
    opening.now = { ...opening.now, code };
    //? One that a save brought again was typed into before its code was read.
    if (opening.isTouched) this.#keep(opening);
  }

  askEdit(row: Row) {
    this.opens += 1;
    this.isShown = true;
    this.loading = { row, opens: this.opens };
    return this.loading;
  }

  readEdit(asked: { row: Row; opens: number }, stored: Stored | null) {
    const isOwn = this.loading === asked;
    if (isOwn) this.loading = null;
    if (asked.opens !== this.opens) return;
    if (stored) this.#openRow(asked.row, stored);
    else if (this.opening?.row !== asked.row) this.isShown = false;
  }

  #openRow(row: Row, { fields, version }: Stored) {
    this.#open({ row, key: this.#keyOf(`id:${row}`), version, base: { ...fields, pin: null }, seedDates: [] });
  }

  /** The page in front draws what it holds, as it does when it comes to the front or is given another payload. */
  fill() {
    const { page } = this;
    if (page.page === "new" || page.page === "dayNew") {
      if (this.isShown && page.filled === page.page) return;
      page.filled = page.page;
      this.openNew(page.page, `new:${page.page}`);
      return;
    }
    if (!page.payload) return;
    const { row, stored } = page.payload;
    const key = `${row}@${stored.version}`;
    const isHeld = this.opening?.row === row && this.opening.version === stored.version;
    if (this.isShown && (page.filled === key || isHeld)) return;
    page.filled = key;
    this.opens += 1;
    this.loading = null;
    this.#openRow(row, stored);
    this.isShown = true;
  }

  visit(page: PlanPage) {
    const before = this.pages.at(-1);
    const isTurned = !!before && this.#isSamePlace(before.page, page);
    if (!isTurned) this.#leavePage();
    this.pages.push({ page, payload: null, filled: isTurned ? before.filled : null, left: null });
    if (!isRow(page)) this.fill();
  }

  back() {
    const before = this.pages.pop();
    const { page } = this;
    if (!before) return;
    const isTurned = this.#isSamePlace(before.page, page.page);
    if (!this.plan.keepsPages) Object.assign(page, { payload: null, filled: isTurned ? before.filled : null });
    if (!isTurned) {
      this.isShown = false;
      this.loading = null;
      this.#showAsLeft();
    }
    if (this.plan.keepsPages || !isRow(page.page)) this.fill();
  }

  /** An action opens a form and moves on to the page that shows it. */
  send(by: PlanButton, { isWritten }: { isWritten: boolean }) {
    const { opening } = this;
    //? A form without a draft of its own drops what the one before has not written yet, as `seedDateDrafts` asks.
    this.isUndecided ||= !isWritten && !!opening?.isTouched;
    this.#leavePage();
    this.openNew(by, null);
    this.pages.push({ page: "sent", payload: null, filled: null, left: null });
  }

  #isSamePlace(before: PlanPage, page: PlanPage) {
    const placeOf = (each: PlanPage) => (isRow(each) ? "row" : /new/i.test(each) ? "new" : each);
    return !!this.plan.keepsPlace && !this.plan.keepsPages && placeOf(before) === placeOf(page);
  }

  /** A page that could not be read draws no editor, in the place of the one that was there. */
  readPage(page: PageState, payload: PageState["payload"]) {
    if (!this.pages.includes(page)) return;
    if (payload) page.payload = payload;
    if (page !== this.page) return;
    if (payload) return void this.fill();
    if (this.opening?.row) this.isShown = false;
    page.filled = null;
  }

  #leavePage() {
    const { opening } = this;
    const before = this.pages.at(-1);
    if (!before) return;
    //? The dialog of a record is closed with its page; whoever comes back presses its button again.
    const isClosed = before.page === "book" && !!opening?.row && this.plan.keepsPages !== "live";
    before.left = this.isEditorShown && opening && !isClosed ? { opening, opens: this.opens } : null;
    this.isShown = false;
    this.loading = null;
  }

  #showAsLeft() {
    const { page } = this;
    const { left } = page;
    const isSameForm =
      !!left &&
      left.opening === this.opening &&
      left.opens === this.opens &&
      (!left.opening.person || left.opening.person === this.person);
    const isFilledHere = isRow(page.page) || isNewPage(page.page);
    if (isSameForm && (this.plan.keepsPages || !isFilledHere)) this.isShown = true;
    else page.filled = null;
    page.left = null;
  }

  type(field: PlanField, value: unknown) {
    const { opening } = this;
    if (!opening) return;
    if (field === "photo")
      this.#uploads = this.#uploads.filter((each) => each.opening !== opening || each.field !== field);
    opening.now = { ...opening.now, [field]: value };
    if (field === "pin") opening.written.add(field);
    this.#keep(opening);
  }

  /** What the form holds is safe from here on, whatever becomes of the page. */
  #keep(opening: Opening) {
    const { base, now, restored, row, version, key } = opening;
    opening.isTouched = true;
    if (!key) return;
    if (this.#drafts.get(key)?.by === null) opening.isOverOther = true;
    const movedNow = movedBetween(base, now);
    if (row) {
      const { offered } = opening;
      if (!offered && draftFields.every((field) => isSame(base[field], now[field]))) return void this.#drop(opening);
      const changed = this.#changedIn(opening).filter((field) => field !== "pin");
      const values = Object.fromEntries(changed.map((field) => [field, now[field]]));
      this.#drafts.set(key, {
        values: { ...offered?.values, ...values },
        leftOut: [],
        origin: {},
        version: offered ? offered.version : version,
        by: opening,
        at: Date.now(),
      });
      return;
    }
    const leftOut = (restored ? restored.leftOut : opening.seedDates).filter((field) => !movedNow.includes(field));
    const fields = draftFields.filter((field) => !(leftOut as string[]).includes(field));
    const pickedOf = (from: Partial<Fields>) => Object.fromEntries(fields.map((field) => [field, from[field]]));
    const origin = restored?.origin ?? pickedOf(base);
    const isUntyped =
      draftFields.every((field) => isSame(base[field], now[field])) || (!!restored && isSame(pickedOf(now), origin));
    if (isUntyped) this.#drop(opening);
    else this.#drafts.set(key, { values: pickedOf(now), leftOut, origin, version: null, by: opening, at: Date.now() });
  }

  #changedIn(opening: Opening): PlanField[] {
    return [...new Set([...movedBetween(opening.base, opening.now), ...opening.written, ...opening.unanswered])];
  }

  upload(field: "photo" | "photos") {
    const { opening } = this;
    if (!opening) return null;
    if (field === "photo")
      this.#uploads = this.#uploads.filter((each) => each.opening !== opening || each.field !== field);
    const upload = { opening, field };
    this.#uploads.push(upload);
    return upload;
  }

  uploaded(upload: Upload, id: string | null) {
    const isAwaited = this.#uploads.includes(upload);
    this.#uploads = this.#uploads.filter((each) => each !== upload);
    const { opening, field } = upload;
    if (!id || !isAwaited || this.opening !== opening) return;
    const value = field === "photo" ? id : [...(opening.now.photos as string[]), id];
    opening.now = { ...opening.now, [field]: value };
    this.#keep(opening);
  }

  /** A file is asked for again once it is in, and the form that holds it by then is written once more. */
  lookedAt(name: string) {
    const { opening } = this;
    if (opening && [opening.now.photo, ...(opening.now.photos as string[])].includes(name)) this.#keep(opening);
  }

  save(): Save | null {
    const { opening } = this;
    if (!opening) return null;
    const kept = this.#drafts.get(opening.key ?? "");
    const isOwn = !!kept?.by || kept === opening.restored || kept === opening.offered;
    const save = {
      opening,
      sent: opening.now,
      changed: opening.row ? this.#changedIn(opening) : [],
      kept: (isOwn && kept) || null,
      offered: opening.offered,
      opens: this.opens,
    };
    this.#saving.push(save);
    return save;
  }

  #isTakenBack({ opening: { base, now }, sent }: Save, field: PlanField) {
    return isSame(now[field], base[field]) && !isSame(now[field], sent[field]);
  }

  /** Whether a press that sent nothing is one more on a new form that is being saved as it is, which makes one record. */
  joins(save: Save) {
    this.#saving.splice(this.#saving.indexOf(save), 1);
    return (
      !save.opening.row && this.#saving.some(({ opening, sent }) => opening === save.opening && sent === save.sent)
    );
  }

  /** `stored` is the record as the server answers it. */
  saved(save: Save, answer: PlanAnswer, { isOverwrite, stored }: { isOverwrite?: true; stored?: Stored | null } = {}) {
    this.#saving.splice(this.#saving.indexOf(save), 1);
    const { opening } = save;
    if (answer !== "ok") {
      const isTakenBack = !this.#drafts.has(opening.key ?? "") && movedBetween(save.sent, opening.now).length > 0;
      const isReopened = this.opening !== opening && (this.opening?.key === opening.key || isTakenBack);
      this.isUndecided ||= !!opening.key && isReopened;
      //? Taken back during the save, a field is a change again once that fails: a draft still to be written has it too.
      const kept = this.#drafts.get(opening.key ?? "");
      const isWaiting = !!opening.row && !!kept && Date.now() - kept.at < draftMs;
      this.isUndecided ||= isWaiting && save.changed.some((field) => this.#isTakenBack(save, field));
      if (!isOverwrite) for (const field of save.changed) opening.unanswered.add(field);
      return;
    }
    const { page } = this.page;
    const isFilledHere = isRow(page) || isNewPage(page);
    const isBroughtAgain = !!this.plan.resets && isFilledHere && this.isEditorShown && this.opening === opening;
    if (save.opens === this.opens && this.opening?.row === opening.row) {
      const present = this.opening;
      this.opening = null;
      this.#drop(opening);
      if (stored && !isBroughtAgain) this.#keepTypedSince(save, present, stored);
    } else if (opening.key) {
      const kept = this.#drafts.get(opening.key);
      if (kept && isSavedWith(kept, save)) this.#drafts.delete(opening.key);
      else if (kept?.by && opening.row && stored) this.#keepUnsaved(opening.key, kept, save, stored);
    }
    if (save.opens === this.opens) this.isShown = false;
    if (isBroughtAgain && save.opens === this.opens) this.#bringAgain(save, stored);
  }

  /** Typed over what somebody else wrote meanwhile, it is a draft of the record as the form opened with it. */
  #versionUnder(typed: string[], { opening, sent, changed }: Save, { fields, version }: Stored) {
    const ofOthers = movedBetween(sent, fields).filter((field) => !changed.includes(field));
    return ofOthers.some((field) => typed.includes(field)) ? opening.version : version;
  }

  /** What was typed into the form of a record while it was saved is a draft of the record as it is stored now. */
  #keepTypedSince(save: Save, present: Opening, stored: Stored) {
    const { opening, sent } = save;
    const { row, key, base, now } = present;
    //? A draft thrown away during the save has left the form as it opened, where nobody typed.
    if (!row || !key || now === base) return;
    //? The record may have been read anew meanwhile, and its form holds the values from before the save.
    const isAnew = present !== opening;
    const typed = isAnew ? this.#changedIn(present) : planFields;
    const changed = movedBetween(sent, now).filter((field) => field !== "pin" && typed.includes(field));
    if (!changed.length) return;
    //? Another tab has a draft of it too: both are kept, and how they are offered is for `typedDuringSave.test.ts`.
    this.isUndecided ||= this.#drafts.has(key);
    const values = Object.fromEntries(changed.map((field) => [field, now[field]]));
    const version = this.#versionUnder(changed, save, stored);
    this.#drafts.set(key, { values, leftOut: [], origin: {}, version, by: present, at: Date.now() });
  }

  /** The draft of a form that was left during its save goes on without what was saved. */
  #keepUnsaved(key: string, kept: Kept, save: Save, stored: Stored) {
    const { sent, offered } = save;
    if ((kept.version ?? 0) > stored.version) return;
    const left = Object.entries(kept.values).filter(([field, value]) => !isSame(value, sent[field as PlanField]));
    if (!left.length) return void this.#drafts.delete(key);
    //? One with an older draft in it, which nobody chose yet, is offered as that was.
    const version = offered
      ? kept.version
      : this.#versionUnder(
          left.map(([field]) => field),
          save,
          stored,
        );
    this.#drafts.set(key, { ...kept, values: Object.fromEntries(left), version });
  }

  /** What was typed while the save was under way goes on in the form that takes the place of the saved one. */
  #bringAgain({ opening: { row, now, base }, sent }: Save, stored?: Stored | null) {
    const { page } = this.page;
    if (isNewPage(page)) this.openNew(page, `new:${page}`);
    else if (isRow(page) && stored) {
      this.opens += 1;
      this.#openRow(page, stored);
      this.isShown = true;
    }
    //? What a discard has put back into a new form is in the next one too, but for the code that its model made.
    const typed = row ? planFields : movedBetween(base, now);
    if (now === base) return;
    for (const field of movedBetween(sent, now)) if (typed.includes(field)) this.type(field, now[field]);
  }

  cancel() {
    this.isShown = false;
  }

  restore() {
    const { opening } = this;
    if (!opening?.offered) return;
    this.#uploads = this.#uploads.filter((each) => each.opening !== opening);
    this.#restore(opening, opening.offered);
    this.#keep(opening);
  }

  discard() {
    const { opening } = this;
    if (!opening) return;
    this.#drop(opening);
    if (opening.restored) {
      opening.now = opening.base;
      opening.written.clear();
      opening.restored = null;
      this.#uploads = this.#uploads.filter((each) => each.opening !== opening);
    }
    const wasOffered = !!opening.offered;
    opening.offered = null;
    if (wasOffered) this.#keep(opening);
  }

  /** The same form in another tab of the browser, typed into since. */
  typeInOtherTab(title: string) {
    const key = this.opening?.key ?? "";
    const kept = this.#drafts.get(key);
    if (kept) this.#drafts.set(key, { ...kept, values: { ...kept.values, title }, by: null, at: Date.now() });
    return !!kept;
  }

  #drop(opening: Opening) {
    const { key, restored, offered, isOverOther } = opening;
    if (!key) return;
    const kept = this.#drafts.get(key);
    if (kept?.by === null && kept !== restored && kept !== offered) return;
    if (kept?.by === opening && isOverOther) this.isUndecided = true;
    this.#drafts.delete(key);
  }

  /** What a visitor typed into the form that is open goes on with whoever signs in. */
  signIn(person: Person) {
    this.person = person;
    const { opening } = this;
    if (!opening || opening.person) return;
    opening.person = person;
    if (!opening.key) return;
    this.#reconcile();
    const before = opening.key;
    opening.key = this.#keyOf(before.slice(before.indexOf("|") + 1));
    //? Where the person had a draft of this form, both are kept: which one is on offer is for `visitorDrafts.test.ts`.
    this.isUndecided ||= this.#drafts.has(opening.key);
    //? Nor does a person see whose the draft is that a save still holds of this form, opened again meanwhile.
    this.isUndecided ||= this.#saving.some((save) => save.opening !== opening && save.opening.key === before);
    const kept = this.#drafts.get(before);
    if (!kept) return;
    //? What another tab wrote stays the visitors', and only the words of this form go on.
    if (!kept.by && kept !== opening.restored && kept !== opening.offered) return void this.#keep(opening);
    this.#drafts.delete(before);
    this.#drafts.set(opening.key, kept);
  }

  signOut({ isEnd = false } = {}) {
    this.person = null;
    if (!isEnd) this.#hasSignedOut = true;
  }

  reload() {
    for (const [key, { at }] of [...this.#drafts]) if (Date.now() - at > keptMs) this.#drafts.delete(key);
    this.opening = null;
    this.isShown = false;
    this.loading = null;
    this.#saving.length = 0;
    this.#uploads = [];
    const { page } = this.page;
    this.pages.length = 0;
    this.pages.push({ page, payload: null, filled: null, left: null });
    if (!isRow(page)) this.fill();
  }
}
