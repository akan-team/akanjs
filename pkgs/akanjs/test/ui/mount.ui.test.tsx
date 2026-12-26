import { afterEach, describe, expect, jest, test } from "bun:test";
import { getAuthToken, router, setAuth } from "akanjs/client";
import { type ReactNode, useEffect, useState } from "react";
import { mount } from ".";
import { stubOutbound } from "../signalSandbox";
import { Err, fetch, Rename, st, Task, usePage } from "./taskApp.fixture";

const taskId = "0123456789abcdef01234567";
const nameTaken = () => {
  throw new Err("task.error.nameTaken");
};
const taskOf = (title: string) => ({
  id: taskId,
  title,
  createdAt: new Date(),
  updatedAt: new Date(),
  removedAt: null,
});
const leftOvers: unknown[] = [];

afterEach(() => {
  leftOvers.push(document.querySelectorAll("form").length);
});

describe("mount", () => {
  test("a refused save keeps what was typed and says why", async () => {
    const screen = await mount(<Rename taskId={taskId} />, { answers: { renameTask: nameTaken } });

    await screen.type(screen.byRole("textbox", "Name"), "Rent");
    await screen.press(screen.byRole("button", "Save"));

    expect(screen.byRole("textbox", "Name")).toHaveProperty("value", "Rent");
    expect(screen.messages()).toEqual(["This name is taken."]);
    expect(screen.byText("This name is taken.")).toBeDefined();
    expect(screen.calls("renameTask")).toEqual([[taskId, "Rent"]]);
  });

  test("the next mount starts with no call, toast, session or store state of the one before", async () => {
    const screen = await mount(<Rename taskId={taskId} />, { answers: { renameTask: taskOf("Rent") } });
    expect(screen.messages()).toEqual([]);
    expect(screen.calls("renameTask")).toEqual([]);

    setAuth({ jwt: "a.b.c" });
    localStorage.setItem("kept", "yes");
    await screen.key(screen.byRole("textbox"), "Enter");
    expect(screen.byRole("status").textContent).toBe("1");
    expect(getAuthToken()).toBe("a.b.c");
  });

  test("and none of its storage, whatever the state it asks for", async () => {
    const screen = await mount(<Rename taskId={taskId} />, { state: { titles: ["Rent"] } });

    expect(screen.byRole("status").textContent).toBe("0");
    expect(getAuthToken()).toBeUndefined();
    expect(localStorage.getItem("kept")).toBeNull();
    expect(st.get()).toMatchObject({ titles: ["Rent"], renamed: 0 });
    expect(document.querySelectorAll("form")).toHaveLength(1);
  });

  test("draws in the language and at the address it is given", async () => {
    const Where = () => {
      const { lang, path } = usePage();
      return (
        <p>
          {lang} {path} {window.location.pathname}
        </p>
      );
    };
    const screen = await mount([<Rename key="r" taskId={taskId} />, <Where key="w" />], {
      lang: "ko",
      path: "/task/t1?tab=log",
    });

    expect(screen.byRole("textbox", "이름")).toBeDefined();
    expect(screen.byText("ko /task/t1 /ko/task/t1")).toBeDefined();
    expect(window.location.search).toBe("?tab=log");
  });

  test("moves the address where the page goes, and reads it anew", async () => {
    const Where = () => <p>at {st.use.path()}</p>;
    const screen = await mount(<Where />, { path: "/task" });
    expect(screen.byText("at /task")).toBeDefined();

    router.push("/task/t1");
    await screen.settle();
    expect(screen.byText("at /task/t1")).toBeDefined();
  });

  test("a second render is drawn over the first and keeps what was typed", async () => {
    const Titled = ({ title, children }: { title: string; children: ReactNode }) => (
      <section aria-label={title}>{children}</section>
    );
    const drawn = (title: string) => (
      <Titled title={title}>
        <Rename taskId={taskId} />
      </Titled>
    );
    const screen = await mount(drawn("First"));
    await screen.type(screen.byRole("textbox"), "Rent");

    await screen.rerender(drawn("Second"));
    expect(screen.byRole("region", "Second")).toBeDefined();
    expect(screen.byRole("textbox")).toHaveProperty("value", "Rent");
  });

  test("an answer held back leaves the page waiting until it comes", async () => {
    let answer = (_titles: string[]) => {};
    const held = new Promise<string[]>((resolve) => {
      answer = resolve;
    });
    const Titles = () => {
      const titles = st.use.titles();
      useEffect(() => void st.do.readTitles(), []);
      return <p>{titles.join(" and ") || "waiting"}</p>;
    };
    const screen = await mount(<Titles />, { answers: { taskTitles: () => held } });
    expect(screen.byText("waiting")).toBeDefined();

    answer(["Rent", "Milk"]);
    expect(await screen.waitFor(() => screen.byText("Rent and Milk"))).toBeDefined();
  });

  test("an answer reaches the page as the wire carries it", async () => {
    const sent = taskOf("Rent");
    await mount(<Rename taskId={taskId} />, { answers: { renameTask: sent } });

    const task = await fetch.renameTask(taskId, "Rent");
    expect(task).toBeInstanceOf(Task);
    expect(task).toMatchObject({ id: taskId, title: "Rent" });
  });

  test("a fake clock is taken away after the test that set it", async () => {
    const Late = () => {
      const [isLate, setLate] = useState(false);
      useEffect(() => {
        const timer = setTimeout(() => setLate(true), 60_000);
        return () => clearTimeout(timer);
      }, []);
      return <p>{isLate ? "late" : "early"}</p>;
    };
    jest.useFakeTimers();
    const screen = await mount(<Late />);
    expect(screen.byText("early")).toBeDefined();

    await expect(screen.waitFor(() => screen.byText("late"), 20)).rejects.toThrow('No element that reads "late"');

    jest.advanceTimersByTime(60_000);
    await screen.settle();
    expect(screen.byText("late")).toBeDefined();
  });

  test("runs on the real clock again, and nothing of an earlier test is still drawn", async () => {
    await Bun.sleep(1);
    expect(document.body.childElementCount).toBe(0);
    expect(leftOvers.every((count) => count === 0 || count === 1)).toBe(true);
  });
});

describe("mount without an answer", () => {
  test("fails the press that called the endpoint, by its name", async () => {
    const screen = await mount(<Rename taskId={taskId} />);

    await expect(screen.press(screen.byRole("button", "Save"))).rejects.toThrow(
      "The page called renameTask, which this test does not answer. Name it in mount's options: { answers: { renameTask: … } }",
    );
  });

  test("says so for a message, which no caller waits for", async () => {
    const Nudge = () => <button onClick={() => fetch.nudgeTask(taskId)}>Nudge</button>;
    const screen = await mount(<Nudge />);
    await expect(screen.press(screen.byRole("button"))).rejects.toThrow("The page called nudgeTask");

    const answered = await mount(<Nudge />, { answers: { nudgeTask: null } });
    await answered.press(answered.allByRole("button").at(-1) as HTMLElement);
    expect(answered.calls("nudgeTask")).toEqual([[taskId], [taskId]]);
  });

  test("refuses a state no store holds", async () => {
    await expect(mount(<p />, { state: { titels: [] } })).rejects.toThrow("mount's state names titels");
  });
});

describe("a failure of the page itself", () => {
  test("is told by the mount that drew it", async () => {
    const Broken = () => {
      throw new Error("no such task");
    };
    await expect(mount(<Broken />)).rejects.toThrow("no such task");
  });

  test("is quiet where a store action has shown it and a handler lets it go", async () => {
    const save = async () => {
      try {
        await st.do.renameTask(taskId, "Rent");
      } finally {
        saved.push("closed");
      }
    };
    const saved: string[] = [];
    const Field = ({ onSave }: { onSave: () => Promise<void> }) => <button onClick={() => void onSave()}>Save</button>;
    const screen = await mount(<Field onSave={save} />, { answers: { renameTask: nameTaken } });
    await screen.press(screen.byRole("button", "Save"));

    expect(saved).toEqual(["closed"]);
    expect(screen.messages()).toEqual(["This name is taken."]);
  });
});

describe("the network", () => {
  test("is refused, on this machine too, unless the test answers the address", async () => {
    await expect(globalThis.fetch("http://localhost:1/health")).rejects.toThrow(
      "reached for http://localhost:1/health",
    );
    await expect(globalThis.fetch("https://example.test/")).rejects.toThrow("has no network");
    expect(() => new WebSocket("ws://localhost:1/ws")).toThrow("reached for ws://localhost:1/ws");

    const restore = stubOutbound("example.test", () => Response.json({ ok: true }));
    expect(await (await globalThis.fetch("https://example.test/")).json()).toEqual({ ok: true });
    restore();
  });
});

describe("the screen", () => {
  test("throws with what is there", async () => {
    const screen = await mount(<Rename taskId={taskId} />);

    expect(() => screen.byRole("button", "Remove")).toThrow(
      'No button "Remove" on the screen, which has: form "Name Save 0", textbox "Name", button "Save", status "0"',
    );
    expect(() => screen.byText("Saved")).toThrow('No element that reads "Saved" on the screen');
    expect(() => screen.byRole("button", /저장/)).toThrow("No button /저장/ on the screen");
  });
});
