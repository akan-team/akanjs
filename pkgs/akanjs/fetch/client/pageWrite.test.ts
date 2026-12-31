import { afterEach, beforeEach, expect, test } from "bun:test";
import { FetchClient } from "./fetchClient";
import { PageWrite } from "./pageWrite";
import { argOf, SentRequests } from "./sentRequests.fixture";

const origin = "https://api.example/api";
const write = { type: "mutation", returns: { refName: "Any" } } as const;
const client = new FetchClient(origin, {}, {
  pageWrite: {
    endpoint: {
      signInWith: { ...write, args: [argOf("body", "code")] },
      signInAs: { ...write, args: [argOf("body", "code")] },
      signInAt: { ...write, args: [argOf("search", "code")] },
      signInByFile: { ...write, args: [argOf("upload", "file", "Upload")] },
      askWith: { type: "query", args: [argOf("search", "code")], returns: { refName: "Any" } },
    },
  },
} as never).handler as { [call: string]: (...told: unknown[]) => Promise<{ jwt: string; roles: string[] }> };

const renderEnv = process.env.AKAN_PUBLIC_RENDER_ENV;
const option = { duringRender: true };
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
let requests: SentRequests;
let isStillTheirs = true;
beforeEach(() => {
  process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
  requests = new SentRequests(...["first", "second", "third"].map((jwt) => ({ jwt, roles: [jwt] })));
  isStillTheirs = true;
  PageWrite.begin(false);
});
afterEach(() => {
  PageWrite.end(true);
  requests[Symbol.dispose]();
  FetchClient.setBridge(null);
  if (renderEnv === undefined) delete process.env.AKAN_PUBLIC_RENDER_ENV;
  else process.env.AKAN_PUBLIC_RENDER_ENV = renderEnv;
});

const moved = () => PageWrite.moved(() => isStillTheirs);
const runsAgain = () => {
  PageWrite.begin(true);
  PageWrite.end(false);
};
/** What the page's write answers, asked again once the first one's answer has moved the account. */
const againAfter = async (first: () => Promise<{ jwt: string }>, again = first) => {
  await first();
  moved();
  runsAgain();
  return (await again()).jwt;
};

test("the write that moved the account is answered once more with what it had, and sent after that", async () => {
  expect(await againAfter(() => client.signInWith("a", option))).toBe("first");
  expect((await client.signInWith("a", option)).jwt).toBe("second");
  expect(requests.all).toHaveLength(2);
});

test("what the page did to the answer is not in the one handed to it again", async () => {
  const again = await againAfter(async () => {
    const answer = await client.signInWith("a", option);
    const roles = answer.roles.join();
    answer.roles.push("changed");
    return { jwt: roles };
  });
  expect(again).toBe("first");
});

test.each<[string, () => Promise<{ jwt: string }>, () => Promise<{ jwt: string }>]>([
  ["with other words", () => client.signInWith("a", option), () => client.signInWith("b", option)],
  ["with other words in its address", () => client.signInAt("a", option), () => client.signInAt("b", option)],
  ["of another name", () => client.signInWith("a", option), () => client.signInAs("a", option)],
  [
    "to another server",
    () => client.signInWith("a", option),
    () => client.signInWith("a", { origin: "https://b.example/api" }),
  ],
  ["of a file", () => client.signInByFile(new File(["a"], "a")), () => client.signInByFile(new File(["b"], "b"))],
  ["that reads", () => client.askWith("a"), () => client.askWith("a")],
])("a call %s is sent", async (_, first, again) => {
  expect(await againAfter(first, again)).toBe("second");
});

test("a write is sent where no page is run in place of another", async () => {
  await client.signInWith("a", option);
  moved();
  PageWrite.begin(false);
  expect((await client.signInWith("a", option)).jwt).toBe("second");
  PageWrite.end(false);
});

test("a write whose answer came in an earlier task than the move is sent", async () => {
  const again = await againAfter(async () => {
    const answer = await client.signInWith("a", option);
    await wait();
    return answer;
  });
  expect(again).toBe("second");
});

test("a write is sent once somebody else is there", async () => {
  await client.signInWith("a", option);
  moved();
  runsAgain();
  isStillTheirs = false;
  expect((await client.signInWith("a", option)).jwt).toBe("second");
});

test("a write is sent once the page that was run again is there, and not before the last of its layers is", async () => {
  await client.signInWith("a", option);
  moved();
  PageWrite.begin(true);
  PageWrite.end(true);
  expect((await client.signInWith("a", option)).jwt).toBe("first");
  moved();

  await client.signInWith("b", option);
  moved();
  PageWrite.begin(true);
  PageWrite.end(false);
  PageWrite.end(true);
  PageWrite.begin(true);
  expect((await client.signInWith("b", option)).jwt).toBe("third");
});

test("nothing is kept while no page is on its way", async () => {
  PageWrite.end(true);
  await client.signInWith("a", option);
  moved();
  PageWrite.begin(true);
  expect((await client.signInWith("a", option)).jwt).toBe("second");
});

test("a page that a server draws sends every write", async () => {
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  expect(await againAfter(() => client.signInWith("a", option))).toBe("second");
});

test("a write that goes through a bridge is answered once more like any other", async () => {
  let asked = 0;
  FetchClient.setBridge({ call: async () => ({ jwt: `bridged ${(asked += 1)}`, roles: [] }) } as never);
  expect(await againAfter(() => client.signInWith("a", option))).toBe("bridged 1");
});
