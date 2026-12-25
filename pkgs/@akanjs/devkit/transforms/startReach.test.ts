import { describe, expect, test } from "bun:test";
import { StartReach } from "./startReach";

const reachedBy = (source: string, name = "Page", ...path: string[]) => {
  const reached = StartReach.read(source, "/app/Page.tsx").exported(name, path);
  if (reached.kind !== "run") return reached;
  return {
    uses: reached.run.uses.map((use) => [use.name, ...use.path].join(".")),
    opens: reached.run.opens.map(({ specifier, names }) => `${specifier}#${names.join(",")}`),
  };
};
const usedBy = (source: string, name?: string) => {
  const reached = reachedBy(source, name);
  return "uses" in reached ? reached.uses : null;
};
const openedBy = (source: string, name?: string, ...path: string[]) => {
  const reached = reachedBy(source, name, ...path);
  return "opens" in reached ? reached.opens : null;
};

describe("StartReach", () => {
  test("reads what a component draws and calls, and what the pieces in its own file do", () => {
    expect(
      usedBy(`
        const useRow = () => useSize();
        export const Page = () => {
          const row = useRow();
          const body = <Body row={row} />;
          return <Layout header={<Header />}>{body}{rows.map((item) => <Row {...item} />)}</Layout>;
        };
      `),
    ).toEqual(["useRow", "Body", "Layout", "Header", "rows.map", "Row"]);
  });

  test("leaves out what stands under a condition, and what follows a component that may draw nothing", () => {
    expect(
      usedBy(`
        export const Page = ({ open }) => {
          useReady();
          if (open) return <Opened />;
          const head = open ? <Head /> : <Bare />;
          if (!open) return null;
          return <Body>{open && <Panel />}{open || <Closed />}</Body>;
        };
      `),
    ).toEqual(["useReady"]);
    expect(usedBy(`export const Page = ({ wait }) => { if (wait) return <Skeleton />; return <Body />; };`)).toEqual([
      "Body",
    ]);
    expect(usedBy(`export const Page = ({ wait }) => { if (wait) return wait; return <Body />; };`)).toEqual(["Body"]);
    expect(usedBy("export const load = () => { if (cache) return cache; return make(); };", "load")).toEqual([]);
  });

  test("runs an effect and a promise's continuation, and leaves out a handler and a callback that is only kept", () => {
    const source = `
      export const Page = () => {
        const load = useCallback(() => import("./kept"), []);
        const show = () => import("./shown");
        useEffect(() => { void import("./effect").then((m) => m.start()); load(); }, []);
        useEffect(() => { return () => void import("./cleanup"); }, []);
        return <button onClick={() => import("./press")} onFocus={show}>{list((item) => <Row />)}</button>;
      };
    `;
    expect(openedBy(source)).toEqual(["./effect#start", "./kept#default"]);
  });

  test("names what a late part gives: its default export, a name picked in then, or a destructured one", () => {
    expect(openedBy(`export const Page = lazy(() => import("./Part"));`)).toEqual(["./Part#default"]);
    expect(openedBy(`export const Page = lazy(() => import("./Part").then((m) => ({ default: m.Part })));`)).toEqual([
      "./Part#Part",
    ]);
    expect(openedBy(`export const Page = lazy(() => import("./Part").then(({ Part: P }) => P));`)).toEqual([
      "./Part#Part",
    ]);
    expect(openedBy("export const Page = () => { useEffect(() => { void import(name); }); return null; };")).toEqual(
      [],
    );
  });

  test("follows a wrapper to what it wraps, and both sides of a value picked as the module loads", () => {
    expect(usedBy(`const Inner = () => <Body />; export const Page = memo(forwardRef(Inner));`)).toEqual([
      "memo",
      "forwardRef",
      "Inner",
    ]);
    expect(usedBy(`export const Page = isNative ? NativePage : WebPage;`)).toEqual(["NativePage", "WebPage"]);
  });

  test("leads on through an object's members, a namespace, a static member and one given later", () => {
    const parts = `
      import * as Unit from "./Unit";
      import { Header } from "./Header";
      export const Memo = { Unit, Late: lazy(() => import("./Late")), Own: () => <Card /> };
      export class Kit { static Header = Header; static open() { return import("./Kit"); } }
      export const Card = () => null;
      Card.Header = Header;
    `;
    expect(reachedBy(parts, "Memo", "Unit", "Card")).toMatchObject({
      kind: "import",
      from: { specifier: "./Unit", imported: "*" },
      path: ["Card"],
    });
    expect(openedBy(parts, "Memo", "Late")).toEqual(["./Late#default"]);
    expect(openedBy(parts, "Memo", "Late", "preload")).toEqual(["./Late#default"]);
    expect(openedBy(parts, "Memo", "Late", "displayName")).toEqual([]);
    expect(openedBy(parts, "Memo")).toEqual([]);
    expect(openedBy(parts, "Kit", "open")).toEqual(["./Kit#default"]);
    for (const owner of ["Kit", "Card"])
      expect(reachedBy(parts, owner, "Header")).toMatchObject({ kind: "import", from: { imported: "Header" } });
  });

  test("says where an export comes from when the file only passes it on", () => {
    const source = `export { Inner as Page } from "./inner"; export * from "./rest"; export { default } from "./def";`;
    expect(reachedBy(source)).toMatchObject({ kind: "import", from: { specifier: "./inner", imported: "Inner" } });
    expect(reachedBy(source, "default")).toMatchObject({ kind: "import", from: { imported: "default" } });
    expect(reachedBy(source, "Other")).toMatchObject({ kind: "stars", specifiers: ["./rest"], name: "Other" });
  });

  test("keeps what a module does as it is evaluated apart from what its exports do", () => {
    const reach = StartReach.read(
      `const ready = import("./early"); void warm(); export const Page = () => import("./late");`,
      "/app/Page.tsx",
    );
    expect(reach.evaluated.opens).toEqual([{ specifier: "./early", names: ["default"] }]);
    expect(reach.evaluated.uses).toEqual([{ name: "warm", path: [] }]);
  });

  test("reads a class component by what it draws and does once it is there", () => {
    expect(
      openedBy(`
        export class Page extends Component {
          part = import("./field");
          componentDidMount() { void import("./mount"); }
          onPress() { void import("./press"); }
          render() { return <Body />; }
        }
      `),
    ).toEqual(["./field#default", "./mount#default"]);
  });

  test("ends on a name that stands for itself", () => {
    expect(openedBy("export const Page = Other; const Other = Page;")).toEqual([]);
  });
});
