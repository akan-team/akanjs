import { Scheduler } from "../schedule.adaptor";
import { DEFAULT_TOKENIZER } from "../searchIndex";
import { SqliteDatabase } from "./SqliteDatabase";

//? A script: nothing of a server runs here, so no one else hears of a rejection.
const scheduler = new Scheduler();
const database = new SqliteDatabase();
const search = { enabled: false, tokenizer: DEFAULT_TOKENIZER };
Object.assign(database, { scheduler, config: { filePath: ":memory:", journalMode: "MEMORY", search } });
await database.onInit();
await database.getConnection().execute(`CREATE TABLE "probe" ("title" TEXT)`);

const save = async () => void (await database.getConnection().execute(`INSERT INTO "probe" ("title") VALUES ('late')`));
const refused = database.transaction(() => {
  setTimeout(() => void save(), 5);
  throw new Error("the card was refused");
});
await refused.catch(() => undefined);
await Bun.sleep(50);
console.info("went on");
if (process.argv.includes("--fails")) void Promise.reject(new Error("one of its own"));
await Bun.sleep(50);
console.info("ended");
await database.onDestroy();
await scheduler.onDestroy();
