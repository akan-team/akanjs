import { afterEach, expect, test } from "bun:test";
import { getEnv } from "akanjs/base";
import { mount } from "akanjs/test/ui";
import MarkdownBody from "./MarkdownBody";

const home = { ...getEnv() };
const picture = "/api/localFile/getBlob/a.png";
const elsewhere = "https://cdn.example.com/b.png";
const text = `![a](${picture}) ![b](${elsewhere}) [c](/orders)`;
const addresses = async () => {
  const screen = await mount(<MarkdownBody>{text}</MarkdownBody>);
  const drawn = [...document.querySelectorAll("img, a")];
  const found = drawn.map((tag) => tag.getAttribute("src") ?? tag.getAttribute("href"));
  screen.unmount();
  return found;
};

afterEach(() => void Object.assign(getEnv(), home));

test("a stored picture in a text comes from the app's server, and a link stays as it is written", async () => {
  expect(await addresses()).toEqual([picture, elsewhere, "/orders"]);
  Object.assign(getEnv(), { renderMode: "csr", serverHttpUri: "https://hub.example/api" });
  expect(await addresses()).toEqual([`https://hub.example${picture}`, elsewhere, "/orders"]);
});
