import { describe, expect, test } from "bun:test";
import { BluetoothFinds } from "../src/finds.ts";
import { BluetoothHub } from "../src/hub.ts";
import { BluetoothLink, type LinkDriver, pieces } from "../src/link.ts";
import vectors from "./vectors/link.json";

/** Runs `[what happens, ...what the link asks for]`; ios and android run the same steps in scripts/bluetooth-vectors.ts. */
class Recorder implements LinkDriver {
  readonly link: BluetoothLink;
  readonly #say: (asked: string) => void;
  readonly #ended: () => void;
  constructor(say: (asked: string) => void, reconnect = false, ended = () => {}) {
    this.link = new BluetoothLink(this, reconnect);
    this.#say = say;
    this.#ended = ended;
  }
  open = (again: boolean) => this.#say(`open ${again ? "again" : "first"}`);
  prepare = () => this.#say("prepare");
  notify = (key: string) => this.#say(`notify ${key}`);
  waitFor = (ms: number) => this.#say(`wait ${ms}`);
  shut = () => this.#say("shut");
  answer: LinkDriver["answer"] = (failure) => {
    this.#say(`answer ${failure ? `${failure.code} ${failure.message}` : "ok"}`);
    if (failure) this.#ended();
  };
  tell: LinkDriver["tell"] = (state) => {
    this.#say(`tell ${state}`);
    if (state === "disconnected") this.#ended();
  };
}

function happen(link: BluetoothLink, step: string) {
  const [name = "", ...rest] = step.split(" ");
  const text = rest.join(" ");
  if (name === "lost") return link.lost({ code: "NOT_FOUND", message: text });
  if (name === "refused") return link.refused({ code: "PERMISSION_DENIED", message: text });
  if (name === "subscribed" || name === "unsubscribed") return link[name](text);
  if (name === "on" || name === "off") return link.radio(name === "on");
  if (name === "resume") return link.resume(text === "on");
  const inputs = ["start", "opened", "prepared", "notified", "waited", "late", "changed", "keep", "close"] as const;
  const input = inputs.find((each) => each === name);
  if (!input) throw new Error(`unknown step ${step}`);
  link[input]();
}

describe("the life of a connection", () => {
  for (const { name, reconnect, steps } of vectors.links)
    test(name, () => {
      let asked: string[] = [];
      const { link } = new Recorder((each) => void asked.push(each), reconnect);
      for (const [step = "", ...wanted] of steps) {
        asked = [];
        happen(link, step);
        expect({ step, asked }).toEqual({ step, asked: wanted });
      }
    });

  test("where a long value is cut", () => {
    for (const [length, size, cuts] of vectors.pieces as [number, number, string][])
      expect(
        pieces(length, size)
          .map(([start, end]) => `${start}-${end}`)
          .join(" "),
      ).toBe(cuts);
  });
});

/** On a Mac each page has these two in TypeScript; a phone has them in Swift or Kotlin. */
describe("the scan and the connections of a page", () => {
  for (const { name, steps } of vectors.hub)
    test(name, () => {
      let asked: string[] = [];
      const hub = new BluetoothHub<Recorder>({
        startScan: (services) => void asked.push(`radio scan ${services.join(",") || "-"}`),
        stopScan: () => void asked.push("radio still"),
      });
      const calls: Record<string, (rest: string) => void> = {
        scan: (services) => hub.scan(services === "-" ? [] : services.split(",")),
        still: () => hub.still(),
        connect: (id) =>
          hub.open(
            id,
            new Recorder(
              (each) => void asked.push(`${id} ${each}`),
              false,
              () => hub.ended(id),
            ),
          ),
        disconnect: (id) => hub.disconnect(id),
        leave: () => hub.leave(),
        on: () => hub.radio(true),
        off: () => hub.radio(false),
      };
      for (const [step = "", ...wanted] of steps) {
        asked = [];
        const [first = "", ...rest] = step.split(" ");
        const session = hub.session(first);
        if (session) happen(session.link, rest.join(" "));
        else calls[first]?.(rest.join(" "));
        expect({ step, asked }).toEqual({ step, asked: wanted });
      }
    });
});

describe("the devices of a scan", () => {
  const known = (text = "-") => (text === "-" ? null : text);
  for (const { name, steps } of vectors.found)
    test(name, () => {
      const finds = new BluetoothFinds();
      for (const [step = "", ...wanted] of steps) {
        const [now, heard, id, title, rssi, services] = step.split(" ");
        if (heard && id)
          finds.heard(
            {
              id,
              name: known(title),
              rssi: known(rssi) === null ? null : Number(rssi),
              services: known(services)?.split(",") ?? [],
            },
            Number(now),
          );
        finds.forget(Number(now));
        const list = finds.list.map((each) =>
          [each.id, each.name ?? "-", each.rssi ?? "-", each.services.join(",") || "-"].join(" "),
        );
        expect({ step, list }).toEqual({ step, list: wanted });
      }
    });
});
