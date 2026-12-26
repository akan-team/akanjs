import { ID } from "akanjs/base";
import { by, from, into, type SchemaOf } from "akanjs/document";
import * as cnst from "../cnst";

export class PushLogFilter extends from(cnst.PushLog, (filter) => ({
  query: {
    ofUser: filter()
      .arg("userId", ID, { ref: "user" })
      .query((userId) => ({ user: userId })),
    unreadOfUser: filter()
      .arg("userId", ID, { ref: "user" })
      .query((userId) => ({ user: userId, status: "unread" })),
    createdBefore: filter()
      .arg("cutoff", Date)
      .query((cutoff, q) => ({ createdAt: q.lt(cutoff) })),
    // A row is removed only along with its person, so this is when they left.
    removedBefore: filter()
      .arg("cutoff", Date)
      .query((cutoff, q) => ({ removedAt: q.lt(cutoff) })),
  },
  sort: {},
})) {}

export class PushLog extends by(cnst.PushLog) {
  // unread -> read, once its person opens it or reads them all.
  read() {
    this.status = "read";
    return this;
  }
}

export class PushLogModel extends into(PushLog, PushLogFilter, cnst.pushLog, () => ({})) {
  static override _onSchema(schema: SchemaOf<PushLogModel, PushLog>) {
    schema.index({ removedAt: 1, user: 1, createdAt: 1 }, { name: "pushLog_user_at" });
    schema.index({ createdAt: 1 }, { name: "pushLog_at" });
  }
}
