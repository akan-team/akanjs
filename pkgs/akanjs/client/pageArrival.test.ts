import "../test/registerDom";
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { PageArrival } from "./pageArrival";

const regions: ShadowRoot[] = [];
const attachShadow = Element.prototype.attachShadow;
const shadows = spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
  const root = attachShadow.call(this, init);
  regions.push(root);
  return root;
});
afterAll(() => shadows.mockRestore());
beforeAll(async () => void (await import("./pageGuide")));

const settle = async () => await Bun.sleep(150);
const said = () => regions.at(-1)?.textContent;
const find = (selector: string) => document.querySelector<HTMLElement>(selector) as HTMLElement;
const focused = () => document.activeElement?.id;
const pageOf = (html: string) => {
  find("#page").innerHTML = html;
};
const press = (selector: string) => {
  find(selector).focus();
  find(selector).click();
};
const goTo = async (path: string, title: string, html: string, entry?: string, from?: string) => {
  PageArrival.leave(from);
  pageOf(html);
  document.title = title;
  PageArrival.arrive(path, entry);
  PageArrival.say();
  await settle();
};

beforeEach(() => {
  document.title = "List";
  document.body.innerHTML =
    '<nav><a id="docs" href="/docs">Docs</a></nav><div id="page"><h1 id="list">List</h1><a id="one" href="/one">One</a></div><div id="bottomInsetContainer"></div>';
  PageArrival.watch("/list");
  find("#docs").focus();
});

describe("a page that comes without a document load", () => {
  test("is said by its title, and takes the focus the pressed link had to its heading", async () => {
    press("#one");
    await goTo("/one", "One", '<h1 id="heading">The first</h1>');
    expect(said()).toBe("One");
    expect(focused()).toBe("heading");
  });

  test("is said by its heading where the title stays the app's, and again on the next one of that heading", async () => {
    press("#docs");
    await goTo("/one", "List", "<h1>Item</h1>");
    expect(said()).toBe("Item");
    PageArrival.leave();
    expect(said()).toBe("");
    PageArrival.arrive("/two");
    PageArrival.say();
    await settle();
    expect(said()).toBe("Item");
  });

  test("is said once where the heading that takes the focus has the same words", async () => {
    press("#one");
    await goTo("/one", "One", '<h1 id="heading"> One </h1>');
    expect([focused(), said()]).toEqual(["heading", ""]);
    press("#docs");
    await goTo("/docs", "Docs", "<h1>Docs</h1>");
    expect([focused(), said()]).toEqual(["docs", "Docs"]);
  });

  test("is said, and takes the focus, though the page left has its title only on the way", async () => {
    press("#one");
    PageArrival.leave();
    document.title = "List of all";
    PageArrival.say();
    pageOf('<h1 id="heading">The first</h1>');
    PageArrival.arrive("/one");
    document.title = "One";
    PageArrival.say();
    await settle();
    expect([focused(), said()]).toEqual(["heading", "One"]);
  });

  test("starts at no heading of the frame around it", async () => {
    find("nav").insertAdjacentHTML("beforebegin", "<header><h1>Shop</h1></header>");
    document.body.insertAdjacentHTML("beforeend", "<footer><section><h3>Company</h3></section></footer>");
    press("#one");
    await goTo("/one", "List", "<p>Loading</p>");
    expect([document.activeElement?.localName, said()]).toEqual(["body", "List"]);

    pageOf('<a id="two" href="/two">Two</a>');
    press("#two");
    await goTo("/two", "List", '<article><header><h1 id="heading">Red shoes</h1></header></article>');
    expect(focused()).toBe("heading");

    pageOf('<a id="three" href="/three">Three</a>');
    press("#three");
    await goTo("/three", "List", '<h2 id="second">Blue shoes</h2>');
    expect(focused()).toBe("second");
  });

  test("leaves the focus on a link that is still there, focused or, as in Safari, only pressed", async () => {
    press("#docs");
    await goTo("/docs", "Docs", '<h1 id="heading">Docs</h1>');
    expect(focused()).toBe("docs");
    find("#docs").click();
    find("#docs").blur();
    await goTo("/docs/more", "More", '<h1 id="heading">More</h1>');
    expect(document.activeElement).toBe(document.body);
    expect(said()).toBe("More");
  });

  //? React writes the value of a controlled textarea into its text.
  for (const field of ['<textarea id="box">He</textarea>', '<div id="box" contenteditable="true">He</div>'])
    test(`leaves the focus in a layout's box typed into during the move: ${field}`, async () => {
      find("nav").innerHTML = field;
      press("#box");
      PageArrival.leave();
      find("#box").textContent = "Hel";
      pageOf('<h1 id="heading">Chat</h1>');
      PageArrival.arrive("/chat/2");
      find("#box").textContent = "Hello";
      await settle();
      expect(focused()).toBe("box");
    });

  test("leaves a field the page focused, and an open dialog, alone", async () => {
    press("#one");
    PageArrival.leave();
    pageOf('<h1 id="heading">New</h1><input id="name">');
    PageArrival.arrive("/new");
    find("#name").focus();
    await settle();
    expect(focused()).toBe("name");

    pageOf('<a id="next" href="/next">Next</a>');
    press("#next");
    await goTo("/next", "Next", '<h1 id="heading">Next</h1><div role="dialog" aria-modal="true">Sure?</div>');
    expect(document.activeElement).toBe(document.body);
  });

  test("moves no focus where nothing was pressed, or only the query changed", async () => {
    press("#one");
    await goTo("/bare", "Bare", "<p>Nothing to start from</p>");
    await goTo("/one", "One", '<h1 id="heading">One</h1>');
    expect(document.activeElement).toBe(document.body);
    await goTo("/list", "List", '<a id="one" href="/one">One</a>');

    press("#one");
    await goTo("/list", "List", '<h1 id="heading">List</h1>');
    expect(document.activeElement).toBe(document.body);
    expect(said()).toBe("");
  });

  test("takes the focus off a link React drew the next page's into, and leaves it on one that says the same", async () => {
    pageOf('<a id="one" href="/one">One</a>');
    press("#one");
    PageArrival.leave();
    find("#page").insertAdjacentHTML("afterbegin", '<h1 id="heading">One</h1>');
    Object.assign(find("#one"), { href: "/one/share", textContent: "Share" });
    PageArrival.arrive("/one");
    await settle();
    expect(focused()).toBe("heading");

    press("#one");
    PageArrival.leave();
    find("#one").setAttribute("href", "/two/share");
    PageArrival.arrive("/two");
    await settle();
    expect(focused()).toBe("one");
  });

  test("gives way to the page after it", async () => {
    press("#one");
    PageArrival.leave();
    pageOf('<h1 id="heading">One</h1>');
    PageArrival.arrive("/one");
    PageArrival.say();
    PageArrival.leave();
    await settle();
    expect(document.activeElement).toBe(document.body);
    expect(said()).toBe("");
  });

  test("keeps a screen reader from the top of a page whose scroll was put back", async () => {
    press("#one");
    const rect = spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: -400 } as DOMRect);
    try {
      await goTo("/one", "One", '<h1 id="heading">One</h1>');
      expect(document.activeElement).toBe(document.body);
    } finally {
      rect.mockRestore();
    }
  });
});

describe("a page come back to", () => {
  const list = '<h1 id="list">List</h1><a id="one" href="/one">One</a>';

  test("has the focus on what was pressed there, the same element or the link drawn anew", async () => {
    const kept = find("#one");
    const twin = kept.cloneNode(true);
    press("#one");
    await goTo("/one", "One", "<h1>One</h1>", "entry-one", "entry-list");
    PageArrival.leave("entry-one");
    find("#page").replaceChildren(twin, kept);
    PageArrival.arrive("/list", "entry-list");
    await settle();
    expect(document.activeElement).toBe(kept);

    press("#one");
    await goTo("/one", "One", "<h1>One</h1>", "entry-two", "entry-list");
    await goTo("/list", "List", list, "entry-list", "entry-two");
    expect(focused()).toBe("one");
  });

  test("remembers no more places than a browser goes back to", async () => {
    press("#one");
    for (let entry = 0; entry <= 100; entry++) PageArrival.leave(`entry-${entry}`);
    PageArrival.arrive("/one");
    await goTo("/list", "List", list, "entry-0");
    expect(focused()).toBe("list");
    press("#one");
    await goTo("/one", "One", "<h1>One</h1>", "entry-one", "entry-list");
    await goTo("/list", "List", list, "entry-100", "entry-one");
    expect(focused()).toBe("one");
  });

  test("has it on its heading where that was a field, which would raise a phone's keyboard", async () => {
    pageOf('<h1 id="list">List</h1><input id="search">');
    const kept = [...find("#page").children];
    find("#search").focus();
    await goTo("/found", "Found", "<h1>Found</h1>", "entry-found", "entry-list");
    PageArrival.leave("entry-found");
    find("#page").replaceChildren(...kept);
    PageArrival.arrive("/list", "entry-list");
    await settle();
    expect(focused()).toBe("list");
  });
});

test("a tab whose page draws a bar of its own keeps the focus on the same tab", async () => {
  const bar = '<a id="home" href="/list">Home</a><a id="inbox" href="/inbox">Inbox</a>';
  find("#bottomInsetContainer").innerHTML = bar;
  press("#inbox");
  PageArrival.leave();
  find("#bottomInsetContainer").innerHTML = bar;
  pageOf("<h1>Inbox</h1>");
  PageArrival.arrive("/inbox");
  await settle();
  expect(focused()).toBe("inbox");
});
