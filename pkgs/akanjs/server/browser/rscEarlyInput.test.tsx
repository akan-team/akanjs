import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.edge";
import { earlyInputSource } from "../shared/earlyInput";
import { RscEarlyInput } from "./rscEarlyInput";
import { EarlyInputDocument } from "./rscEarlyInput.document.fixture";

//? A static import runs before the page's DOM is there, and a React that found none hears no typing.
const { hydrateRoot } = await import("react-dom/client");

let root: Root | undefined;
let html = "";

beforeAll(async () => {
  const stream = await renderToReadableStream(<EarlyInputDocument />);
  await stream.allReady;
  html = await Bun.readableStreamToText(stream);
});

const serve = (body?: string) => {
  document.documentElement.removeAttribute("data-late");
  document.documentElement.innerHTML = html.slice(html.indexOf("<head>"), html.lastIndexOf("</html>"));
  if (body) document.body.innerHTML = body;
  globalThis.earlyInputLog = [];
  new Function("self", earlyInputSource)(globalThis);
};
const goLive = () =>
  act(async () => {
    RscEarlyInput.hydrating(() => {
      root = hydrateRoot(document, <EarlyInputDocument />);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const at = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const log = () => globalThis.earlyInputLog;
const held = () => [...(globalThis.__AKAN_EARLY_INPUT__?.held.keys() ?? [])].map((element) => element.id);

afterEach(async () => {
  mock.restore();
  globalThis.__AKAN_EARLY_INPUT__?.stop();
  globalThis.__AKAN_EARLY_INPUT__ = undefined;
  globalThis.earlyInputChunk = undefined;
  globalThis.earlyInputBeforeRedraw = undefined;
  await act(async () => root?.unmount());
  root = undefined;
});

const trusted = (element: Element, event: Event) => {
  Object.defineProperty(event, "isTrusted", { value: true });
  element.dispatchEvent(event);
};
const press = async (id: string) => {
  await act(async () => trusted(at(id), new MouseEvent("mouseup", { bubbles: true, cancelable: true })));
  await act(async () => trusted(at(id), new MouseEvent("click", { bubbles: true, cancelable: true })));
};
const holdChunk = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  globalThis.earlyInputChunk = promise;
  return () =>
    act(async () => {
      resolve();
      await promise;
      await new Promise((settled) => setTimeout(settled, 5));
    });
};
/** The next try of a replay comes when the test says so, not when the machine gets to it. */
const holdRetries = () => {
  const held: (() => void)[] = [];
  const later = globalThis.setTimeout;
  const keep = (run: () => void, ms?: number) => (ms === 100 ? held.push(run) : later(run, ms));
  spyOn(globalThis, "setTimeout").mockImplementation(keep as unknown as typeof setTimeout);
  return () => {
    for (const run of held.splice(0)) run();
  };
};
const pastRetry = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 250)));

describe("the early input recorder", () => {
  test("keeps a press the browser does nothing for, and leaves the browser what it does itself", () => {
    serve(`
      <button id="button" type="button"><i id="icon"></i></button>
      <div id="row"></div>
      <button id="loose"></button>
      <a id="link" href="/there"><span id="inLink"></span></a>
      <a id="anchor"></a>
      <details><summary id="summary"></summary></details>
      <button id="popover" popovertarget="row" type="button"></button>
      <input id="field" /><label id="label"></label>
      <my-toggle id="custom"></my-toggle>
      <form action="/search"><button id="sends"></button></form>
      <form method="dialog"><button id="closes"></button></form>
    `);
    for (const id of ["icon", "row", "loose", "inLink", "anchor", "summary", "popover", "field", "label", "custom"])
      at(id).click();
    expect(held()).toEqual(["button", "row", "loose", "anchor"]);
    const sent: string[] = [];
    document.addEventListener("submit", (event) => {
      sent.push((event.target as Element).querySelector("button")?.id ?? "");
      event.preventDefault();
    });
    at("sends").click();
    at("closes").click();
    expect(sent).toContain("sends");
    expect(held()).toEqual(["button", "row", "loose", "anchor"]);
  });

  test("keeps a press on a form that React answers, by its own action or its button's", () => {
    const action = `action="javascript:throw new Error('React form unexpectedly submitted.')"`;
    serve(`
      <form id="form" ${action}><input /><button id="acts"></button><button id="leaves" formaction="/there"></button></form>
      <form action="/search"><button id="saves" form${action}></button></form>
    `);
    for (const id of ["acts", "saves"]) at(id).click();
    const enter = new Event("submit", { bubbles: true, cancelable: true });
    at("form").dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(held()).toEqual(["acts", "saves", "form"]);
    const leaving = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.addEventListener("submit", (event) => event.preventDefault(), { once: true });
    at("leaves").dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });

  test("takes two presses on one focusable row for one, whichever part of it is hit", () => {
    serve(
      '<div id="row" tabindex="0"><i id="icon"></i><b id="words"></b></div><div><i id="one"></i><b id="two"></b></div>',
    );
    for (const id of ["icon", "words", "one", "two"]) at(id).click();
    expect(held()).toEqual(["row", "one", "two"]);
  });

  test("lets a listener outside React hear a kept press only when it is replayed", async () => {
    serve();
    let heard = 0;
    const hear = () => (heard += 1);
    document.addEventListener("click", hear);
    at("other").click();
    expect(heard).toBe(0);
    await goLive();
    expect(heard).toBe(1);
    document.removeEventListener("click", hear);
  });

  test("holds back a submit that would load the page again with the typed values in its URL", () => {
    serve('<form id="form"><input id="secret" name="secret" /><button id="send"></button></form>');
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    at("send").dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const enter = new Event("submit", { bubbles: true, cancelable: true });
    at("form").dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(held()).toEqual(["send", "form"]);
  });
});

describe("RscEarlyInput", () => {
  for (const selector of ["body", "#other"])
    test(`replays a press on #other where a listener of ${selector} lets no dragend through`, async () => {
      serve();
      const stopping = document.querySelector(selector);
      stopping?.addEventListener("dragend", (event) => event.stopImmediatePropagation(), true);
      at("other").click();
      await goLive();
      expect(log()).toEqual(["other"]);
    });

  test("replays each control's last press once, in the order they were last pressed", async () => {
    serve();
    at("icon").click();
    at("other").click();
    at("icon").click();
    await goLive();
    expect(log()).toEqual(["other", "press"]);
    at("press").click();
    expect(log()).toEqual(["other", "press", "press"]);
  });

  test("tells React of a box ticked before it was listening, before the press that follows", async () => {
    serve();
    at("agreed").click();
    at("send").click();
    await goLive();
    expect(at("state").textContent).toBe(" true small");
    expect(at<HTMLInputElement>("agreed").checked).toBe(true);
    expect(log()).toEqual(["submit  true small"]);
  });

  test("answers a press with the page as the press before it left it", async () => {
    serve();
    at("turn").click();
    at("keep").click();
    await goLive();
    expect(at("turn").getAttribute("aria-checked")).toBe("true");
    expect(log()).toEqual(["keep true"]);
  });

  test("saves with what a field shows, also where it was changed once more after the save was pressed", async () => {
    serve();
    const size = at<HTMLSelectElement>("size");
    const pick = (value: string) => {
      size.value = value;
      size.dispatchEvent(new Event("input", { bubbles: true }));
    };
    pick("large");
    at("send").click();
    pick("large");
    await goLive();
    expect(log()).toEqual(["submit  false large"]);
  });

  test("leaves a field that follows the caret every letter typed into it", async () => {
    serve();
    await goLive();
    const words = at<HTMLTextAreaElement>("words");
    await act(async () => words.focus());
    for (const letter of "typed")
      await act(async () => {
        const typed = `${words.value}${letter}`;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(words, typed);
        words.setSelectionRange(typed.length, typed.length);
        const input = new Event("input", { bubbles: true });
        Object.defineProperty(input, "isTrusted", { value: true });
        words.dispatchEvent(input);
      });
    expect(words.value).toBe("typed");
  });

  test("hydrates and nothing more when nothing was done", async () => {
    serve();
    await goLive();
    expect(log()).toEqual([]);
    at("other").click();
    expect(log()).toEqual(["other"]);
  });

  test("replays a press on a part that comes later once it is there", async () => {
    serve();
    const chunkCame = holdChunk();
    await goLive();
    await press("late");
    expect(log()).toEqual([]);
    await chunkCame();
    await pastRetry();
    expect(log()).toEqual(["late"]);
  });

  const fillLate = (value: string) => {
    at<HTMLInputElement>("lateText").value = value;
    at("lateText").dispatchEvent(new Event("input", { bubbles: true }));
    const told: string[] = [];
    at("lateText").addEventListener("input", () => told.push(at<HTMLInputElement>("lateText").value));
    return told;
  };

  test("leaves a text in its field while the part that came alive draws itself again", async () => {
    serve();
    const chunkCame = holdChunk();
    await goLive();
    fillLate("typed");
    at<HTMLTextAreaElement>("lateNote").value = "drawn and on";
    at("lateNote").dispatchEvent(new Event("input", { bubbles: true }));
    const shown = () => ["lateText", "lateNote"].map((id) => at<HTMLInputElement>(id).value);
    await chunkCame();
    expect(shown()).toEqual(["typed", "drawn and on"]);
    await pastRetry();
    expect(shown()).toEqual(["typed", "drawn and on"]);
    at<HTMLInputElement>("lateText").value = "";
    expect(shown()).toEqual(["", "drawn and on"]);
  });

  test("tells a part that comes later of what a script filled in", async () => {
    serve();
    const chunkCame = holdChunk();
    await goLive();
    const told = fillLate("filled in");
    await chunkCame();
    await pastRetry();
    expect(told).toContain("filled in");
  });

  test("hands over what a field holds as the next key goes down, before its letter comes", async () => {
    serve();
    holdRetries();
    const chunkCame = holdChunk();
    const told = fillLate("typed");
    await goLive();
    await chunkCame();
    expect(told).toEqual([]);
    await act(async () => at("lateText").dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true })));
    expect(told).toEqual(["typed"]);
  });

  test("hands over what was done in a part before a press that came ahead of the replay", async () => {
    serve();
    const chunkCame = holdChunk();
    await goLive();
    fillLate("typed");
    at("lateText").addEventListener("input", () => globalThis.earlyInputLog?.push("told"));
    await press("late");
    await chunkCame();
    await press("other");
    await pastRetry();
    expect([...new Set(log())]).toEqual(["told", "late", "other"]);
  });

  describe("in a part whose fields React has drawn and left for what comes after them", () => {
    const shownOf = (...ids: string[]) => ids.map((id) => at<HTMLInputElement>(id).value);

    const typeEarly = () => {
      for (const [id, text] of Object.entries({ lateName: "typed", lateAbout: "drawn and on" })) {
        at(id).dispatchEvent(new Event("beforeinput", { bubbles: true }));
        at<HTMLInputElement>(id).value = text;
        at(id).dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    const knownOf = (...ids: string[]) => ids.map((id) => at(`${id}State`).textContent);

    test("leaves a text in its field as the part comes alive, and tells of it", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      typeEarly();
      await pastRetry();
      expect(shownOf("lateName", "lateAbout")).toEqual(["typed", "drawn and on"]);
      await chunkCame();
      expect(shownOf("lateName", "lateAbout")).toEqual(["typed", "drawn and on"]);
      await pastRetry();
      expect(knownOf("lateName", "lateAbout")).toEqual(["typed", "drawn and on"]);
      at<HTMLInputElement>("lateName").value = "";
      expect(shownOf("lateName", "lateAbout")).toEqual(["", "drawn and on"]);
    });

    test("leaves a text in its field that is told between two draws of the part", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      const retry = holdRetries();
      let known: (string | null)[] = [];
      globalThis.earlyInputBeforeRedraw = () => {
        known = knownOf("lateName", "lateAbout");
        retry();
      };
      typeEarly();
      await chunkCame();
      expect(known).toEqual(["", "drawn"]);
      expect(shownOf("lateName", "lateAbout")).toEqual(["typed", "drawn and on"]);
      expect(knownOf("lateName", "lateAbout")).toEqual(["typed", "drawn and on"]);
    });

    for (const when of ["before", "after"])
      test(`tells of the radio button picked last, and of no other, ${when} the page listened`, async () => {
        serve();
        const chunkCame = holdChunk();
        if (when === "after") await goLive();
        for (const id of ["blue", "green", "blue"]) await press(id);
        if (when === "before") await goLive();
        await chunkCame();
        await pastRetry();
        expect(at("lateFormState").textContent).toBe("false blue");
        expect(at<HTMLInputElement>("blue").checked).toBe(true);
      });

    test("says nothing of a box that is back at what the page drew", async () => {
      serve();
      const chunkCame = holdChunk();
      for (const id of ["lateOn", "lateOn", "blue", "red"]) await press(id);
      await goLive();
      await chunkCame();
      await pastRetry();
      expect(at("lateFormState").textContent).toBe("false red");
    });

    test("takes a tick that comes ahead of the replay of a text, and hands the text over first", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      await press("green");
      await chunkCame();
      await press("lateOn");
      await pastRetry();
      expect(at("lateFormState").textContent).toBe("true green");
    });

    test("answers each press before the one that came ahead of the replay with the page as the last one left it", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      await press("lateTurn");
      await press("lateKeep");
      await chunkCame();
      await press("other");
      await pastRetry();
      expect(log()).toEqual(["keep true red", "other"]);
    });

    test("answers a press once where two acts ask for it at the same time", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      await press("lateTurn");
      await press("late");
      await chunkCame();
      await act(async () => {
        for (const type of ["mouseup", "mouseup"]) at("other").dispatchEvent(new MouseEvent(type, { bubbles: true }));
      });
      expect(log()).toEqual(["late"]);
      expect(at("lateFormState").textContent).toBe("true red");
    });

    for (const [key, id] of Object.entries({ Enter: "lateName", " ": "lateSave" }))
      test(`hands over what was picked before a form is sent with "${key}"`, async () => {
        serve();
        const chunkCame = holdChunk();
        await goLive();
        await press("green");
        await chunkCame();
        await act(async () => at(id).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
        await act(async () => at<HTMLFormElement>("lateForm").requestSubmit());
        expect(log()).toEqual(["save false green"]);
      });

    test("does not put a field back that was changed again once the part was alive", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      const write = (value: string) => {
        at<HTMLInputElement>("lateName").value = value;
        at("lateName").dispatchEvent(new Event("input", { bubbles: true }));
      };
      write("50");
      await chunkCame();
      await act(async () => write("80"));
      await pastRetry();
      expect(shownOf("lateName")).toEqual(["80"]);
    });

    test("leaves the choice made last in a select where the part has just come alive", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      const pick = (value: string) => {
        at<HTMLSelectElement>("lateSize").value = value;
        for (const type of ["input", "change"]) at("lateSize").dispatchEvent(new Event(type, { bubbles: true }));
      };
      pick("medium");
      await chunkCame();
      await act(async () => pick("large"));
      await pastRetry();
      expect([...shownOf("lateSize"), at("lateSizeState").textContent]).toEqual(["large", "large"]);
    });

    test("leaves a form that was reset empty", async () => {
      serve();
      const chunkCame = holdChunk();
      await goLive();
      at<HTMLInputElement>("lateName").value = "typed";
      at("lateName").dispatchEvent(new Event("input", { bubbles: true }));
      //? Not `reset()`, which empties a textarea in this DOM.
      at("lateForm").dispatchEvent(new Event("reset", { bubbles: true }));
      at<HTMLInputElement>("lateName").value = "";
      await chunkCame();
      await pastRetry();
      expect(shownOf("lateName")).toEqual([""]);
    });
  });

  test("answers two presses of the same millisecond, which is as finely as WebKit tells the time", async () => {
    serve();
    for (const id of ["turn", "keep"])
      at(id).dispatchEvent(
        Object.defineProperty(new MouseEvent("click", { bubbles: true, cancelable: true }), "timeStamp", { value: 5 }),
      );
    await goLive();
    expect(log()).toEqual(["keep true"]);
  });

  test("counts a press once when the same control is pressed again before the first is replayed", async () => {
    serve();
    const retry = holdRetries();
    const chunkCame = holdChunk();
    await goLive();
    await press("late");
    await chunkCame();
    await press("late");
    await act(async () => retry());
    expect(log()).toEqual(["late"]);
  });

  test("forgets a press still waiting once another one was answered", async () => {
    serve();
    const chunkCame = holdChunk();
    await goLive();
    await press("late");
    await press("other");
    await chunkCame();
    await pastRetry();
    expect(log()).toEqual(["other"]);
  });

  describe("on a page the browser fills in again by itself", () => {
    const { getEntriesByType } = performance;
    const arriveBy = (type: string) => {
      performance.getEntriesByType = () => [{ type } as unknown as PerformanceEntry];
    };
    afterEach(() => {
      performance.getEntriesByType = getEntriesByType;
    });
    test("tells React of what Firefox put back as it read the page", async () => {
      arriveBy("reload");
      serve();
      at<HTMLInputElement>("agreed").checked = true;
      await goLive();
      expect(at("state").textContent).toBe(" true small");
      expect(at<HTMLInputElement>("agreed").checked).toBe(true);
    });

    test("tells it of what Chrome put back as it showed the page", async () => {
      arriveBy("back_forward");
      serve();
      await goLive();
      at<HTMLInputElement>("agreed").checked = true;
      await act(async () => window.dispatchEvent(new Event("pageshow")));
      expect(at("state").textContent).toBe(" true small");
    });

    for (const when of ["before", "after"])
      test(`does not repeat what a person did ${when} the page listened, once its last picture is there`, async () => {
        arriveBy("reload");
        serve();
        if (when === "before") at("agreed").click();
        await goLive();
        if (when === "after") await act(async () => at("agreed").click());
        let clicks = 0;
        at("agreed").addEventListener("click", () => (clicks += 1));
        await act(async () => window.dispatchEvent(new Event("pageshow")));
        expect([at("state").textContent, clicks]).toEqual([" true small", 0]);
      });

    test("leaves a control as the page drew it that Firefox would have switched on", async () => {
      arriveBy("reload");
      const { userAgent } = navigator;
      Object.defineProperty(navigator, "userAgent", { value: "Firefox/162.0", configurable: true });
      serve();
      at<HTMLButtonElement>("next").disabled = false;
      await new Promise((resolve) => setTimeout(resolve));
      expect(at<HTMLButtonElement>("next").disabled).toBe(true);
      Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
      await goLive();
      await act(async () => at("pick").click());
      expect(at<HTMLButtonElement>("next").disabled).toBe(false);
    });
  });
});
