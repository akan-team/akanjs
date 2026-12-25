import { beforeAll, describe, expect, it, mock } from "bun:test";
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server.browser";

interface DrawnLink {
  href: string;
  className: string;
  onClick: () => void;
}

const links: DrawnLink[] = [];
const read: string[] = [];
let draw: (props: { wideHref?: string | null; isUnread: boolean }) => DrawnLink[];

beforeAll(async () => {
  void mock.module("@libs/shared/client", () => ({
    st: {
      do: {
        readPushLog: async (id: string) => {
          read.push(id);
        },
      },
    },
  }));
  void mock.module("akanjs/ui", () => ({
    Link: ({ children, ...link }: DrawnLink & { children: ReactNode }) => {
      links.push(link);
      return children;
    },
  }));
  const { Open } = await import("./PushLog.Util");
  draw = (props) => {
    links.length = 0;
    renderToString(createElement(Open, { pushLogId: "p1", href: "/chat/1", children: "Hi", ...props }));
    return [...links];
  };
});

describe("PushLog.Util.Open", () => {
  it("is one link where every width goes to the same page", () => {
    const [only, ...rest] = draw({ isUnread: false });
    expect(rest).toEqual([]);
    expect(only?.href).toBe("/chat/1");
    expect(only?.className).not.toContain("hidden");
  });

  it("is a real link to each width's own page", () => {
    const drawn = draw({ wideHref: "/inbox?chat=1", isUnread: false });
    expect(drawn.map(({ href }) => href)).toEqual(["/chat/1", "/inbox?chat=1"]);
    expect(drawn[0]?.className.split(" ")).toContain("md:hidden");
    expect(drawn[1]?.className.split(" ")).toContain("max-md:hidden");
  });

  it("marks a push read once it is opened, and only an unread one", () => {
    draw({ wideHref: "/inbox?chat=1", isUnread: false })[1]?.onClick();
    expect(read).toEqual([]);
    draw({ wideHref: "/inbox?chat=1", isUnread: true })[1]?.onClick();
    expect(read).toEqual(["p1"]);
  });
});
