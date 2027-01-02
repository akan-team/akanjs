import { mock } from "bun:test";
import { SLICE_META } from "akanjs/base";
import { fileUploadContract } from "akanjs/common";
import { type ClientSignal, restoreRemoteError } from "akanjs/fetch";
import { isRow, type PlanAnswer, type PlanField, type Row } from "./formPlan.fixture";
import { type Fields, type FormJudge, isSame, type Save, type Stored } from "./formPlanModel.fixture";
import {
  fieldsOf,
  FileFull,
  fileOf,
  fullOf,
  nameOfId,
  planModel,
  type Visit,
  visitConstant,
  VisitInsight,
} from "./formPlanRecords.fixture";

const refusals: Record<Exclude<PlanAnswer, "ok">, [status: number, key: string]> = {
  invalid: [400, "planVisit.error.invalid"],
  unsigned: [401, "base.error.unauthorized"],
  conflict: [409, "planVisit.error.taken"],
  broken: [500, "base.error.internal"],
  offline: [503, "base.error.serverUnreachable"],
  lost: [504, "base.error.timeout"],
};
const refusalOf = (answer: Exclude<PlanAnswer, "ok">) => {
  const [status, error] = refusals[answer];
  return restoreRemoteError({ error, statusCode: status }, status);
};
/** As the server stores it: a text with an empty default is sent as none where it is empty. */
const storedOf = (input: Visit): Fields => fieldsOf({ ...input, note: input.note || "" });
const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface PlanRequest {
  row: string | null;
  sent: Fields;
  changed: PlanField[] | null;
}
/** What an update names: the fields alone, or with what each of them held as the form was read. */
interface ChangedPolicy {
  changed: PlanField[] | Partial<Visit>;
}

/** Answers what a plan says after so long as it says, and tells the judge the moment before anybody hears it. */
export class PlanServer {
  next: { answer: PlanAnswer; ms: number } = { answer: "ok", ms: 0 };
  requests: PlanRequest[] = [];
  /** The save a press is making, for the request that it leads to. */
  save: Save | null = null;
  uploads: "photo" | "photos" = "photo";
  /** When the last upload is in, from which the form asks for its file again after a while. */
  uploadedAt = 0;
  /** When it last did, which writes the draft once more. */
  askedAt = 0;
  #dues: number[] = [];
  #records = 0;
  #page = 0;

  constructor(private readonly judge: FormJudge) {}

  /** The milliseconds until each answer that is still out. */
  get waits() {
    this.#dues = this.#dues.filter((due) => due > Date.now());
    return this.#dues.map((due) => due - Date.now());
  }

  /** The page that asked is gone, so nobody hears what is still out. */
  hangUp() {
    this.#page += 1;
    this.#dues = [];
  }

  async #wait(ms: number) {
    const page = this.#page;
    let due = Date.now() + ms;
    //? Of two answers in one millisecond the page would draw the first together with the second.
    while (this.#dues.includes(due)) due += 1;
    this.#dues.push(due);
    await after(due - Date.now());
    if (page !== this.#page) await new Promise<never>(() => undefined);
  }

  async #answer<Value>(act: () => Value, heard: (answer: PlanAnswer, value: Value | null) => void): Promise<Value> {
    const { answer, ms } = this.next;
    this.next = { answer: "ok", ms: 0 };
    if (answer === "ok" || answer === "lost") {
      const value = act();
      await this.#wait(ms);
      heard(answer, value);
      if (answer === "ok") return value;
    } else {
      await this.#wait(ms);
      heard(answer, null);
    }
    throw refusalOf(answer);
  }

  read(row: Row, heard: (stored: Stored | null, answer: PlanAnswer) => void): Promise<Stored> {
    return this.#answer(
      () => this.judge.recordOf(row),
      (answer, stored) => heard(answer === "ok" ? stored : null, answer),
    );
  }

  #edit = async (id: string) => {
    const row = nameOfId(id);
    if (!isRow(row)) throw new Error(`nobody edits ${row}`);
    const { loading } = this.judge;
    return fullOf(row, await this.read(row, (stored) => loading && this.judge.readEdit(loading, stored)));
  };

  #create = async (input: Visit) => {
    const { save } = this;
    const sent = storedOf(input);
    const row = `n${++this.#records}`;
    this.requests.push({ row: null, sent, changed: null });
    const created = await this.#answer(
      () => this.judge.store(row, { ...sent, pin: null }),
      (answer, stored) => save && this.judge.saved(save, answer, { stored }),
    );
    return fullOf(row, created);
  };

  #update = async (id: string, input: Visit, { changed: named }: ChangedPolicy = { changed: [] }) => {
    const { save } = this;
    const [row, sent] = [nameOfId(id), storedOf(input)];
    const changed = Array.isArray(named) ? named : (Object.keys(named) as PlanField[]);
    this.requests.push({ row, sent, changed });
    const { fields } = this.judge.recordOf(row);
    const openedWith = Array.isArray(named) ? null : storedOf({ ...input, ...named });
    const overwritten = changed.filter(
      (field) =>
        field !== "pin" &&
        openedWith &&
        !isSame(fields[field], openedWith[field]) &&
        !isSame(fields[field], sent[field]),
    );
    if (overwritten.length && this.next.answer === "ok") {
      const { ms } = this.next;
      this.next = { answer: "ok", ms: 0 };
      await this.#wait(ms);
      if (save) this.judge.saved(save, "conflict", { isOverwrite: true });
      throw restoreRemoteError(
        { error: "base.error.changedMeanwhile", statusCode: 409, data: { field: overwritten.join() } },
        409,
      );
    }
    const updated = await this.#answer(
      () =>
        this.judge.store(
          row,
          Object.fromEntries(changed.map((field) => [field, field === "pin" ? null : sent[field]])),
        ),
      (answer, stored) => save && this.judge.saved(save, answer, { stored }),
    );
    return fullOf(row, updated);
  };

  #addFiles = async () => {
    const name = `up ${++this.#records}`;
    const upload = this.judge.upload(this.uploads);
    this.uploadedAt = Date.now() + this.next.ms;
    await this.#answer(
      () => name,
      (answer) => upload && this.judge.uploaded(upload, answer === "ok" ? name : null),
    );
    return [new FileFull(fileOf(name))];
  };

  get signal() {
    const calls: Record<string, unknown> = {
      planVisit: this.#edit,
      createPlanVisit: this.#create,
      updatePlanVisit: this.#update,
      planVisitList: async () => [],
      planVisitInsight: async () => new VisitInsight(),
      planFile: async (id: string) => {
        this.askedAt = Date.now();
        this.judge.lookedAt(nameOfId(id));
        return new FileFull(fileOf(nameOfId(id)));
      },
      serializedSignal: { planFile: { endpoint: { addFiles: { fileUpload: true } } } },
      instance: { handler: { [fileUploadContract.handlerKey]: this.#addFiles } },
    };
    return {
      refName: planModel,
      _slice: { [SLICE_META]: {} },
      cnst: visitConstant,
      fetch: new Proxy(calls, { get: (target, key: string) => (target[key] ??= mock(async () => null)) }),
      serializedSignal: { prefix: planModel, endpoint: {}, slice: { "": { args: [] } } },
      slices: [],
    } as unknown as ClientSignal<typeof planModel>;
  }
}
