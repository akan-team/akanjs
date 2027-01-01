"use client";
import { Int, SLICE_META } from "akanjs/base";
import { registerClientRuntime } from "akanjs/client";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal, ServerInit } from "akanjs/fetch";
import { store, StoreRegistry } from "akanjs/store";
import { createRoot } from "react-dom/client";
import { InfiniteScroll } from "../InfiniteScroll";
import { namedStore } from "../namedStore";
import Units from "./Units";

interface Seen {
  rows: number;
  /** Where the first message in sight stood, in each frame as it was painted. */
  places: number[];
}

declare global {
  /** Somebody else writes `count` messages. */
  var hear: (count: number) => void;
  var messagesNow: () => string[];
  /** Scrolls to `above` pixels before the end, and notes each frame from then on. */
  var goToEnd: (above: number) => Seen;
  var framesSeen: () => Seen;
}

const Input = via((f) => ({ title: f(String) }));
const Obj = via(Input, () => ({}));
const Light = via(Obj, ["title"] as const, () => ({}));
const Full = via(Obj, Light, () => ({}));
const Insight = via(Full, (f) => ({ count: f(Int, { default: 0 }) }));
const cnst = ConstantRegistry.buildModel("note", Input, Obj, Full, Light, Insight, {});

const limit = 30;
const messageOf = (nth: number) => ({ id: String(nth).padStart(24, "0"), title: `m${String(nth).padStart(4, "0")}` });
const stored = Array.from({ length: 120 }, (_, idx) => messageOf(120 - idx));
let tell: (event: object) => void = () => undefined;
const calls: Record<string, unknown> = {
  sortValueMap: new Map([["note", { newest: { title: -1 } }]]),
  noteList: async (skip: number, take: number) =>
    stored.slice(skip, skip + take).map((row) => new Light().set(row as never)),
  noteInsight: async () => new Insight().set({ count: stored.length } as never),
  subscribeNoteLive: (told: typeof tell) => {
    tell = told;
    return () => undefined;
  },
};
const signal = {
  refName: "note",
  _slice: { [SLICE_META]: {} },
  cnst,
  fetch: new Proxy(calls, { get: (target, key: string) => (target[key] ??= async () => null) }),
  serializedSignal: { prefix: "note", endpoint: {}, slice: { "": { args: [], live: { sort: ["newest"] } } } },
  slices: [],
} as unknown as ClientSignal<"note">;
class NoteStore extends store(signal, () => ({})) {}
StoreRegistry.register(NoteStore);
StoreRegistry.build(StoreRegistry.merge("chat", NoteStore));

const l = Object.assign((key: string) => key, { trans: (translation: Record<string, string>) => translation.en });
registerClientRuntime({
  usePage: () => ({ path: "/", lang: "en", l }),
  msg: {},
  fetch: { sortKeyMap: new Map([["note", ["newest"]]]), filterQueryMap: new Map([["note", {}]]) },
} as never);

const init = {
  refName: "note",
  sliceName: "note",
  argLength: 0,
  noteObjList: stored.slice(0, limit),
  noteObjInsight: { count: stored.length },
  pageOfNote: 1,
  lastPageOfNote: 4,
  limitOfNote: limit,
  hasMoreOfNote: true,
  queryArgsOfNote: [],
  sortOfNote: "newest",
  noteInitAt: new Date(),
} as unknown as ServerInit<"note", { id: string; title: string }>;

const Chat = () => {
  const hasMore = namedStore.use.hasMoreOfNote() as boolean;
  //? Without the browser's own anchoring, which not every one has, the place is kept by nobody but the list.
  return (
    <div id="box" style={{ height: 500, overflowY: "auto", overflowAnchor: "none", paddingBottom: 12 }}>
      <InfiniteScroll reverse hasMore={hasMore} onLoadMore={async () => await namedStore.do.loadMoreOfNote()}>
        <Units
          noDiv
          init={init}
          pagination={false}
          renderList={(messages) =>
            [...messages].reverse().map(({ id, title }) => (
              <div key={id} data-message={title} style={{ height: 40 + (Number(id) % 3) * 25 }}>
                {title}
              </div>
            ))
          }
        />
      </InfiniteScroll>
    </div>
  );
};

const messages = () => [...document.querySelectorAll<HTMLElement>("[data-message]")];
globalThis.messagesNow = () => messages().map((message) => message.dataset.message ?? "");
globalThis.hear = (count) => {
  for (let turn = 0; turn < count; turn += 1) {
    const message = messageOf(stored.length + 1);
    stored.unshift(message);
    tell({ op: "enter", id: message.id, light: message });
  }
};
const places = new Set<number>();
globalThis.framesSeen = () => ({ rows: messages().length, places: [...places] });
globalThis.goToEnd = (above) => {
  const box = document.getElementById("box");
  if (!box) throw new Error("no chat on the page");
  box.scrollTop = box.scrollHeight - box.clientHeight - above;
  const inSight = messages().find((message) => message.getBoundingClientRect().top >= 0);
  const note = () => {
    //? Told after every `requestAnimationFrame` of a frame and right before its paint.
    const painted = new ResizeObserver(() => {
      painted.disconnect();
      if (inSight) places.add(Math.round(inSight.getBoundingClientRect().top));
    });
    painted.observe(document.body);
    requestAnimationFrame(note);
  };
  requestAnimationFrame(note);
  return framesSeen();
};

createRoot(document.body.appendChild(document.createElement("div"))).render(<Chat />);
