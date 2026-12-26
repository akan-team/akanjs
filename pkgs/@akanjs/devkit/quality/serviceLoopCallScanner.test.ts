import { describe, expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";
import { ServiceLoopCallScanner } from "./serviceLoopCallScanner";

const scan = (
  body: string,
  answersCaller: (method: string) => boolean = () => true,
  inProcess: (service: string, method: string) => boolean = () => false,
) =>
  new ServiceLoopCallScanner().scan(
    ts.createSourceFile(
      "court.service.ts",
      `export class CourtService extends serve(db.court, () => ({})) {\n${body}\n}\n`,
      ts.ScriptTarget.Latest,
      true,
    ),
    answersCaller,
    inProcess,
  );

const inProcessOf = (body: string) =>
  ServiceLoopCallScanner.inProcessMethodsOf(
    ts
      .createSourceFile("terminal.service.ts", `class TerminalService {\n${body}\n}\n`, ts.ScriptTarget.Latest, true)
      .statements.filter(ts.isClassDeclaration)
      .flatMap((cls) => [...cls.members]),
  );

describe("ServiceLoopCallScanner", () => {
  test("names a service, model or generated query called per item, directly or through a method of its own", () => {
    const calls = scan(`  async syncAll(ids: string[]) {
    for (const id of await this.listIds()) await this.pcService.ping(id);
    await Promise.all(ids.map((id) => this.#touch(id)));
    ids.forEach((id) => this.logger.info(id));
  }
  async #touch(id: string) {
    await this.getCourt(id);
  }`);

    expect(calls).toEqual([{ method: "syncAll", line: 3, calls: ["this.pcService.ping", "this.#touch"] }]);
  });

  test("spares a counted loop, a call made once, and a method no endpoint reaches", () => {
    const body = `  async retry(id: string) {
    for (let attempt = 0; attempt < 3; attempt += 1) await this.courtModel.touch(id);
    while (await this.courtModel.isLocked(id)) await Bun.sleep(10);
  }
  async sweep(ids: string[]) {
    const courts = await this.loadCourtMany(ids);
    for (const court of courts) court.touch();
    await Promise.all(ids.map((id) => this.pcService.ping(id)));
  }`;

    expect(scan(body, (method) => method === "retry")).toEqual([]);
  });

  test("spares a get or load a per-element callback issues in one tick, which the DataLoader batches", () => {
    const calls = scan(`  async courtsOf(ids: string[], pcIds: string[]) {
    await Promise.all(ids.map((id) => this.getCourt(id)));
    await Promise.all(pcIds.map((id) => this.pcModel.loadPc(id)));
    await Promise.all(ids.map((id) => this.courtModel.countCourt({ id })));
    for (const id of ids) await this.courtModel.getCourt(id);
  }`);

    expect(calls).toEqual([
      { method: "courtsOf", line: 5, calls: ["this.courtModel.countCourt", "this.courtModel.getCourt"] },
    ]);
  });

  test("spares what a handler writes when its event comes, in the loop and in a method the loop calls", () => {
    const upload = `this.storage.uploadDataFromStream({
      path: file.name,
      updateProgress: async ({ loaded }) => await this.courtModel.progress(file.name, loaded),
      uploadSuccess: async (url) => await this.courtModel.finish(file.name, url),
      async uploadFail() { await this.courtModel.fail(file.name); },
    });`;
    expect(
      scan(`  async uploadAll(files: File[]) {
    const courts = await this.createCourtMany(files.map(({ name }) => ({ name })));
    files.map((file) => { ${upload} });
    files.forEach((file) => this.#start(file));
    for (const file of files) this.videoApi.encode({ file, onDone: () => void this.courtModel.finish(file.name) });
    return courts;
  }
  #start(file: File) { ${upload} }`),
    ).toEqual([]);
  });

  test("counts the row written beside such a handler", () => {
    const calls = scan(`  async uploadAll(files: File[]) {
    return await Promise.all(files.map((file) => this.#upload(file)));
  }
  async saveAll(courts: Court[]) {
    courts.map((court) => {
      this.storage.uploadDataFromStream({ uploadSuccess: async (url) => await this.courtModel.finish(court.id, url) });
      return this.courtModel.save(court);
    });
  }
  async #upload(file: File) {
    const court = await this.courtModel.createCourt({ name: file.name });
    this.storage.uploadDataFromStream({ uploadSuccess: async (url) => await this.courtModel.finish(court.id, url) });
    return court;
  }`);

    expect(calls).toEqual([
      { method: "uploadAll", line: 3, calls: ["this.#upload"] },
      { method: "saveAll", line: 8, calls: ["this.courtModel.save"] },
    ]);
  });

  test("counts a function the call may run at once, and a value worked out for a handler's name", () => {
    const calls = scan(`  async saveAll(courts: Court[]) {
    for (const court of courts) await retry({ run: async () => await this.courtModel.save(court) });
    await Promise.all(courts.map((court) => work({ do: async () => await this.courtModel.touch(court) })));
    courts.forEach((court) => this.queue.add({ once: () => this.courtModel.ping(court), only: () => null }));
    courts.forEach((court) => this.videoApi.encode({ onDone: this.courtModel.finisherOf(court) }));
    const saves = courts.map((court) => ({ onDone: async () => await this.courtModel.close(court) }));
    return saves;
  }`);

    expect(calls).toEqual([
      {
        method: "saveAll",
        line: 3,
        calls: [
          "this.courtModel.save",
          "this.courtModel.touch",
          "this.courtModel.ping",
          "this.courtModel.finisherOf",
          "this.courtModel.close",
        ],
      },
    ]);
  });

  test("knows every event of the storage adaptor's request by its name", async () => {
    const adaptor = path.resolve(import.meta.dir, "../../../akanjs/service/predefinedAdaptor/storage.adaptor.ts");
    const request = /interface UploadFromStreamRequest \{([\s\S]*?)\n\}/.exec(await Bun.file(adaptor).text());
    const events = [...(request?.[1] ?? "").matchAll(/^ {2}(\w+)\??: \(/gm)].map(([, name]) => name);

    expect(events).toEqual(["updateProgress", "uploadSuccess", "uploadFail"]);
    for (const event of events)
      expect(
        scan(`  async uploadAll(files: File[]) {
    files.map((file) => this.storage.uploadDataFromStream({ ${event}: () => this.courtModel.write(file) }));
  }`),
      ).toEqual([]);
  });

  test("spares another service's method that is synchronous and reaches no service, model or query", () => {
    const calls = scan(
      `  async listLinks(people: { user: string }[], uploads: { name: string }[]) {
    await Promise.all(people.map(async (p) => ({
      state: await this.signInStateService.stateOf(p.user),
      pending: this.signInTerminalService.pendingEngineOf(p.user),
    })));
    return uploads.map(({ name }) => this.channelFileService.uploadNameOf(name));
  }`,
      () => true,
      (service, method) => `${service}.${method}` !== "signInState.stateOf",
    );

    expect(calls).toEqual([{ method: "listLinks", line: 4, calls: ["this.signInStateService.stateOf"] }]);
  });

  test("counts a method in-process only when it is synchronous, untyped as a Promise and reaches nothing", () => {
    const inProcess = inProcessOf(`  pendingEngineOf(user: string) {
    return this.#pending.get(user)?.engine ?? null;
  }
  uploadNameOf(name: string): string {
    return this.#trim(name);
  }
  #trim(name: string) {
    return name.trim();
  }
  async stateOf(user: string) {
    return this.#pending.get(user);
  }
  cachedOf(user: string): Promise<string | null> {
    return this.cacheOf(user);
  }
  ownerOf(user: string) {
    return this.userService.ownerOf(user);
  }
  slowNameOf(name: string) {
    return this.stateOf(name);
  }`);

    expect([...inProcess].sort()).toEqual(["#trim", "pendingEngineOf", "uploadNameOf"]);
  });
});
