import { store } from "akanjs/store";

import * as cnst from "../cnst";
import { fetch, sig } from "../useClient";

export class PushLogStore extends store(sig.pushLog, () => ({
  // state
})) {
  // action
  async readPushLog(pushLogId: string) {
    const pushLog = await fetch.readPushLog(pushLogId);
    const { pushLogListInSelf } = this.get();
    const readList = pushLogListInSelf.save();
    readList.set(new cnst.LightPushLog().set(pushLog));
    this.set({ pushLogListInSelf: readList });
  }

  // The write is query-level, so the loaded rows are flipped here rather than refetched.
  async readAllPushLogOfSelf() {
    await fetch.readAllPushLogOfSelf();
    const { pushLogListInSelf } = this.get();
    const readList = pushLogListInSelf.save();
    for (const pushLog of pushLogListInSelf)
      if (pushLog.isUnread()) readList.set(new cnst.LightPushLog().set(pushLog).set({ status: "read" }));
    this.set({ pushLogListInSelf: readList });
  }
}
