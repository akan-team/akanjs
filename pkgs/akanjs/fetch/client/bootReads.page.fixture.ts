import { BootReads } from "./bootReads";
import { EarlyReadsSlot } from "./earlyReads";
import { HttpClient } from "./httpClient";

const paths = ["/api/self", "/api/rooms", "/api/files"];
const storageKey = EarlyReadsSlot.storageKeyOf("slow-phone");
const headers = { Accept: "application/json", "Content-Type": "application/json" };

BootReads.install();
BootReads.replay(
  { v: 1, account: null, reads: paths.map((path) => ({ url: `${location.origin}${path}`, headers, isSigned: false })) },
  { jwt: null, origins: [location.origin] },
);

//? What `bootCsr` does, at the pace the address names.
setTimeout(
  async () => {
    EarlyReadsSlot.get()?.record({ storageKey, jwt: null });
    EarlyReadsSlot.get()?.booted();
    const http = new HttpClient(location.origin);
    const answers = await Promise.all(paths.map((path) => http.get<{ path: string }>(path)));
    Object.assign(globalThis, { bootReadsAnswers: answers.map((answer) => answer.path) });
  },
  Number(location.hash.slice(1)),
);
