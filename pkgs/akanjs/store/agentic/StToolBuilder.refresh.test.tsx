import "../../test/registerDom";
import { expect, test } from "bun:test";
import { ID, Int } from "akanjs/base";
import { AgenticSurface } from "use-agentic";
import Refresh from "../../server/vendor/react-refresh-runtime";

test("a tool whose words or arguments were edited is published anew as development refreshes the page", async () => {
  Refresh.injectIntoGlobalHook(window as Window & typeof globalThis);
  const { act } = await import("react");
  const { AgentProvider } = await import("use-agentic");
  const { StToolDraft } = await import("./StToolDraft");
  const { mount } = await import("../mount.fixture");
  const surface = new AgenticSurface();
  const ran: string[] = [];
  const saved = (useTool: () => unknown) => {
    const Row = () => {
      useTool();
      return null;
    };
    Refresh.register(Row, "Row");
    return Row;
  };
  const Row = saved(() =>
    new StToolDraft("renameRow")
      .desc("Rename a row.")
      .arg("rowId", ID)
      .exec((rowId) => ran.push(`first ${rowId}`)),
  );
  const unmount = mount(
    <AgentProvider surface={surface}>
      <Row />
    </AgentProvider>,
  );
  expect(surface.tool("renameRow")?.description).toBe("Rename a row.");
  saved(() =>
    new StToolDraft("renameRow")
      .desc("Rename one row.")
      .arg("at", Int)
      .arg("rowId", ID)
      .exec((at, rowId) => ran.push(`second ${at} ${rowId}`)),
  );
  act(() => void Refresh.performReactRefresh());
  const renamed = surface.tool("renameRow");
  expect(renamed?.description).toBe("Rename one row.");
  await renamed?.run?.({ at: 1, rowId: "r1" });
  expect(ran).toEqual(["second 1 r1"]);
  unmount();
});
