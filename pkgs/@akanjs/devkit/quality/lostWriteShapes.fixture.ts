import { LostWriteScanner } from "./lostWriteScanner";
import { WorkspaceSourceFiles } from "./workspaceSourceFiles";

/** The parts of a small module of one model, `Order`, that the check reads. */
export interface OrderModule {
  document?: string;
  service: string;
  /** The fields its form writes. */
  constant?: string;
  schema?: string;
  injected?: string;
}

/** One shape of code that reads a row, and writes it once more. */
export interface LostWriteShape extends OrderModule {
  shape: string;
  /** Whether a write of another request is lost, or a step runs twice, where two come at once. */
  loses: boolean;
  /** Set where the check cannot tell it from the source: a line that is wrong, or a loss that is not named. */
  isMissed?: true;
}

export const filesOf = ({ document = "", service, constant = "", schema = "", injected = "" }: OrderModule) => ({
  "apps/shop/lib/order/order.constant.ts": `export class OrderInput extends via((field) => ({ ${constant} })) {}
export class OrderObject extends via(OrderInput, (field) => ({ status: field(String) })) {}
`,
  "apps/shop/lib/order/order.document.ts": `export class OrderFilter extends from(cnst.Order, (filter) => ({
  query: { byStatus: filter().arg("status", String).query((status) => ({ status })) },
  sort: {},
})) {}
export class Order extends by(cnst.Order) {
${document}
}
export class OrderModel extends into(Order, OrderFilter, cnst.order, () => ({})) {
  static override _onSchema(schema: SchemaOf<OrderModel, Order>) {
    ${schema}
  }
}
`,
  "apps/shop/lib/order/order.service.ts": `export class OrderService extends serve(db.order, ({ plug, use }) => ({ ${injected} })) {
${service}
}
`,
});

/** What the check says of the module, a line per save. */
export const linesOf = async (module: OrderModule, others: { [file: string]: string } = {}) => {
  const texts = new Map(Object.entries({ ...filesOf(module), ...others }));
  const files = WorkspaceSourceFiles.ofTree("/workspace", texts);
  const read = await Promise.all([...texts.keys()].map((file) => files.read(file)));
  return new LostWriteScanner(read).scan(read).map(({ warning: { message, fix } }) => `${message} | ${fix}`);
};

const pay = `  pay() {
    if (this.status !== "open") throw new Err("order.error.notOpen");
    this.status = "paid";
    return this;
  }`;
const cancel = `  cancel() {
    if (this.status === "paid") throw new Err("order.error.paid");
    this.status = "cancelled";
    return this;
  }`;
export const close = `  close() {
    if (this.status === "closed") throw new Err("order.error.closed");
    this.status = "closed";
    this.closedAt = dayjs();
    return this;
  }`;
export const attach = `  attach(files: string[]) {
    this.files = files;
    return this;
  }`;
export const finish = `  finish(url: string) {
    if (this.status !== "running") throw new Err("order.error.notRunning");
    this.status = "done";
    this.url = url;
    return this;
  }
  fail() {
    this.status = "failed";
    return this;
  }`;
export const publish = `  publish() {
    if (!this.signedAt) throw new Err("order.error.notSigned");
    this.status = "public";
    return this;
  }
  sign() {
    this.signedAt = dayjs();
    return this;
  }`;
const goLive = `  goLive() {
    this.status = "live";
    return this;
  }`;
export const storage = "storageApi: plug(StorageApi)";
const liveIndex = 'schema.index({ shop: 1 }, { unique: true, where: { status: "live", removedAt: null } });';
/** The method of the service that the check is asked about. */
export const run = (body: string) => `  async run(orderId: string, value: string) {\n${body}\n  }`;
export const changeOne = (step: string) =>
  run(`    const order = await this.getOrder(orderId);\n    return await order.${step}.save();`);

export const withdraw = `  withdraw() {
    this.status = "cancelled";
    return this;
  }`;

export const lostWriteShapes: LostWriteShape[] = [
  { shape: "a status that moves on from another", loses: true, document: pay, service: changeOne("pay()") },
  {
    shape: "a count made from the old one",
    loses: true,
    document: "  add(count: number) {\n    this.stock += count;\n    return this;\n  }",
    service: changeOne("add(1)"),
  },
  {
    shape: "a list with one more entry",
    loses: true,
    document: "  tag(name: string) {\n    this.tags = [...this.tags, name];\n    return this;\n  }",
    service: changeOne("tag(value)"),
  },
  {
    shape: "a status checked by the service",
    loses: true,
    document: cancel,
    service: run(`    const order = await this.getOrder(orderId);
    if (order.status !== "open") throw new Err("order.error.notOpen");
    return await order.set({ status: "paid" }).save();`),
  },
  {
    shape: "a value that turns the old one",
    loses: true,
    document: `  pick(name: string) {
    this.picked = this.picked === name ? "" : name;
    return this;
  }`,
    service: changeOne("pick(value)"),
  },
  {
    shape: "a value a helper makes from the document it is given",
    loses: true,
    document: `  restock(count: number) {
    return this.set(count > 0 ? Order.stocked(this, count) : { note: "none" });
  }
  static stocked(order: Order, count: number) {
    return { stock: order.stock + count };
  }`,
    service: changeOne("restock(1)"),
  },
  {
    shape: "files fetched for a row after its status was checked",
    loses: true,
    injected: storage,
    document: `${attach}\n${cancel}`,
    service: run(`    const order = await this.getOrder(orderId);
    if (order.status !== "open") throw new Err("order.error.notOpen");
    const files = await this.storageApi.download(order.url);
    return await order.attach(files).save();`),
  },
  {
    shape: "files fetched for a row, with no check",
    loses: true,
    injected: storage,
    document: attach,
    service: `${run(`    const order = await this.getOrder(orderId);
    const files = await this.storageApi.download(order.url);
    return await order.attach(files).save();`)}
  async replaceFiles(orderId: string, files: string[]) {
    return await this.changeOrder(orderId, (order) => order.attach(files));
  }`,
  },
  {
    shape: "a title written by a form while another machine makes one",
    loses: true,
    constant: "title: field(String)",
    injected: "llm: plug(LlmAdaptorRole)",
    service: run(`    const order = await this.getOrder(orderId);
    const title = await this.llm.ask(order.note);
    return await order.set({ title }).save();`),
  },
  {
    shape: "a status written after a mail went out",
    loses: true,
    injected: "emailApi: plug(EmailApi)",
    document: cancel,
    service: run(`    const order = await this.getOrder(orderId);
    await this.emailApi.send(value);
    return await order.set({ status: "sent" }).save();`),
  },
  {
    shape: "rows read before a loop that waits for each",
    loses: true,
    injected: storage,
    document: `${goLive}\n${cancel}`,
    service: run(`    for (const order of await this.listByStatus("open")) {
      await order.goLive().save();
      await this.storageApi.publish(order.id);
    }`),
  },
  {
    shape: "a job that takes its row first",
    loses: false,
    injected: storage,
    document: finish,
    service: run(`    const { modifiedCount } = await this.orderModel.Order.updateOne(
      { id: orderId, status: "queued" },
      { status: "running" },
    );
    if (!modifiedCount) return null;
    const order = await this.getOrder(orderId);
    const url = await this.storageApi.upload(order.files);
    return await order.finish(url).save();`),
  },
  {
    shape: "a job that takes its row by a step no other request can take",
    loses: false,
    injected: storage,
    document: `  start() {
    if (this.status !== "queued") throw new Err("order.error.started");
    this.status = "running";
    return this;
  }
${finish}`,
    service: run(`    await this.changeOrder(orderId, (order) => order.start());
    const order = await this.getOrder(orderId);
    const url = await this.storageApi.upload(order.files);
    return await order.finish(url).save();`),
  },
  {
    shape: "a job that goes on whether it took its row or not",
    loses: true,
    injected: storage,
    document: finish,
    service: run(`    await this.orderModel.Order.updateOne({ id: orderId, status: "queued" }, { status: "running" });
    const order = await this.getOrder(orderId);
    const url = await this.storageApi.upload(order.files);
    return await order.finish(url).save();`),
  },
  { shape: "a step with one end", loses: false, document: close, service: changeOne("close()") },
  {
    shape: "a step with one end, which a refund follows",
    loses: true,
    document: close,
    service: run(`    const order = await this.getOrder(orderId);
    await order.close().save();
    await this.pointService.refund(order.owner);`),
  },
  {
    shape: "a step with one end that keeps who ended it",
    loses: true,
    document: `  close(by: string) {
    if (this.status === "closed") throw new Err("order.error.closed");
    this.status = "closed";
    this.closedBy = by;
    return this;
  }`,
    service: changeOne("close(value)"),
  },
  {
    shape: "a step that any other status may come before",
    loses: false,
    document: `  close() {
    if (this.status === "closed" || this.status === "draft") throw new Err("order.error.closed");
    this.status = "closed";
    return this;
  }
  open() {
    this.status = "open";
    return this;
  }`,
    service: changeOne("close()"),
  },
  {
    shape: "a check of a field that is only ever filled",
    loses: false,
    document: publish,
    service: changeOne("publish()"),
  },
  {
    shape: "a check of a field that another step empties",
    loses: true,
    document: `${publish}\n  unsign() {\n    this.signedAt = undefined;\n    return this;\n  }`,
    service: changeOne("publish()"),
  },
  {
    shape: "a check of a field that a form may empty",
    loses: true,
    constant: "signedAt: field(Date).optional()",
    document: publish,
    service: changeOne("publish()"),
  },
  {
    shape: "a check whether the caller may use the new value",
    loses: false,
    document: "  setRole(role: string) {\n    this.role = role;\n    return this;\n  }",
    service: run(`    const order = await this.getOrder(orderId);
    const isNew = value !== order.role;
    if (isNew && !(await this.userService.canGive(value))) throw new Err("order.error.role");
    return await order.setRole(value).save();`),
  },
  {
    shape: "a check whether the caller may use the new value, which the step may also take away",
    loses: false,
    injected: "files: plug(FileApi)",
    document: "  setImage(image: string | null) {\n    return this.set({ image: image ?? undefined });\n  }",
    service: run(`    const order = await this.getOrder(orderId);
    if (value && value !== order.image && !(await this.files.isUploadedBy([value], orderId)))
      throw new Err("order.error.image");
    return await order.setImage(value).save();`),
  },
  {
    shape: "the caller's own value after a wait",
    loses: false,
    constant: "phone: field(String)",
    injected: "smsApi: plug(SmsApi)",
    service: run(`    const order = await this.getOrder(orderId);
    if (!(await this.smsApi.isProven(value))) throw new Err("order.error.phone");
    return await order.set({ phone: value }).save();`),
  },
  {
    shape: "one live row, held by a unique index",
    loses: false,
    schema: liveIndex,
    document: goLive,
    service: run(`    const orders = await this.listByStatus(value);
    if (orders.some((one) => one.status === "live")) throw new Err("order.error.live");
    return await orders[0].goLive().save();`),
  },
  {
    shape: "one live row, held by nothing",
    loses: true,
    document: goLive,
    service: run(`    const orders = await this.listByStatus(value);
    if (orders.some((one) => one.status === "live")) throw new Err("order.error.live");
    return await orders[0].goLive().save();`),
  },
  {
    shape: "a status step that is given what an adaptor answers at once",
    loses: true,
    injected: "packs: plug(BundledPacks)",
    document: `  noteHead(head: string) {
    if (this.status !== "open") throw new Err("order.error.notOpen");
    this.head = head;
    this.status = "noted";
    return this;
  }`,
    service: run(`    const order = await this.getOrder(orderId);
    return await order.noteHead(this.packs.headOf(value)).save();`),
  },
  {
    shape: "a refund the old status decides on",
    loses: true,
    document: withdraw,
    service: run(`    const order = await this.getOrder(orderId);
    const before = order.status;
    await order.withdraw().save();
    if (before !== "cancelled") await this.pointService.refund(order.owner);`),
  },
  {
    shape: "an old status that decides on the save alone",
    loses: false,
    document: withdraw,
    service: run(`    const order = await this.getOrder(orderId);
    if (order.status !== "cancelled") await order.withdraw().save();
    return order;`),
  },
  {
    shape: "a fetch before the row is read",
    loses: false,
    injected: storage,
    document: attach,
    service: `${run(`    const files = await this.storageApi.download(value);
    const order = await this.getOrder(orderId);
    return await order.attach(files).save();`)}
  async replaceFiles(orderId: string, files: string[]) {
    return await this.changeOrder(orderId, (order) => order.attach(files));
  }`,
  },
  {
    shape: "a fetched value nothing else writes",
    loses: false,
    injected: storage,
    service: run(`    const order = await this.getOrder(orderId);
    const thumbnail = await this.storageApi.render(order.id);
    return await order.set({ thumbnail }).save();`),
  },
  {
    shape: "a write that is looked at again and put back",
    loses: false,
    isMissed: true,
    service: run(`    const order = await this.getOrder(orderId);
    const before = order.parent;
    if (order.parent === "root") throw new Err("order.error.root");
    await order.set({ parent: value }).save();
    if (await this.isInLoop(orderId)) {
      await order.set({ parent: before }).save();
      throw new Err("order.error.loop");
    }`),
  },
  {
    shape: "a tool one person runs to move a time back",
    loses: false,
    isMissed: true,
    document: '  age(days: number) {\n    this.at = this.at.subtract(days, "day");\n    return this;\n  }',
    service: changeOne("age(1)"),
  },
  {
    shape: "a new time that the other writer compares before it ends",
    loses: false,
    isMissed: true,
    document: `  requeue() {
    if (this.status === "done") throw new Err("order.error.done");
    this.status = "queued";
    this.queuedAt = dayjs();
    return this;
  }
  finish(queuedAt: Dayjs) {
    if (!this.queuedAt.isSame(queuedAt)) return this;
    this.status = "done";
    return this;
  }`,
    service: changeOne("requeue()"),
  },
  {
    shape: "a request to another machine made with an old value, whose answer alone is saved under a lock",
    loses: true,
    isMissed: true,
    injected: storage,
    document: attach,
    service: run(`    const order = await this.getOrder(orderId);
    const files = await this.storageApi.download(order.url);
    return await this.transaction(async () => {
      const fresh = await this.getOrder(orderId);
      return await fresh.attach(files).save();
    });`),
  },
];
