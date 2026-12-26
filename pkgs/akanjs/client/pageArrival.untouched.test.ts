import "../test/registerDom";
import { expect, mock, test } from "bun:test";
import { PageArrival } from "./pageArrival";

test("a page nobody has touched has what guides to the next one, before a release takes the file", async () => {
  const loaded = Promise.withResolvers<void>();
  await mock.module("./pageGuide", () => {
    loaded.resolve();
    return { PageGuide: { hush: () => undefined } };
  });
  PageArrival.watch("/list");
  await loaded.promise;
  expect(document.activeElement).toBe(document.body);
});
