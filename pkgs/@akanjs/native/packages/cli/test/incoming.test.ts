import { describe, expect, test } from "bun:test";
import { androidIncoming, incomingConfigProblems } from "../src/lib/incoming.ts";
import { parseXml } from "../src/lib/xml.ts";

describe("incoming.share", () => {
  test("a share sheet entry names something the app takes", () => {
    expect(incomingConfigProblems(undefined)).toEqual([]);
    expect(incomingConfigProblems({ share: { text: true } })).toEqual([]);
    expect(incomingConfigProblems({ share: { files: ["image/*", "application/pdf", "*/*"], maxFiles: 1 } })).toEqual(
      [],
    );
    expect(incomingConfigProblems({ share: {} })).toEqual(["incoming.share takes nothing: set text, links or files"]);
    expect(incomingConfigProblems([] as never)).toEqual(["incoming must be an object"]);
    expect(incomingConfigProblems({ share: true } as never)).toEqual(["incoming.share must be an object"]);
    expect(
      incomingConfigProblems({ share: { text: "yes", files: ["image", "Image/PNG", ".pdf"], maxFiles: 0 } } as never),
    ).toEqual([
      "incoming.share.text must be true or false",
      'incoming.share.files: "image" is not a lower case MIME type such as "image/*"',
      'incoming.share.files: "Image/PNG" is not a lower case MIME type such as "image/*"',
      'incoming.share.files: ".pdf" is not a lower case MIME type such as "image/*"',
      "incoming.share.maxFiles must be a whole number from 1 to 100",
    ]);
  });

  const filters = (activity: string[]) =>
    activity.map((filter) => {
      const valuesOf = (tag: string) =>
        parseXml(filter)
          .children.filter(({ name }) => name === tag)
          .flatMap(({ attrs }) => attrs.map(([, value]) => value));
      return { action: valuesOf("action").join(), types: valuesOf("data") };
    });

  test("Android: one filter for a single thing, one for several files, and the rules the plugin reads", () => {
    const { activity, application } = androidIncoming({ share: { links: true, files: ["image/*", "text/csv"] } });
    expect(filters(activity)).toEqual([
      {
        action: "android.intent.action.SEND",
        types: ["text/plain", "image/*", "text/csv", "text/comma-separated-values"],
      },
      { action: "android.intent.action.SEND_MULTIPLE", types: ["image/*", "text/csv", "text/comma-separated-values"] },
    ]);
    const [meta = ""] = application;
    const value = /android:value="([^"]*)"/.exec(meta)?.[1]?.replaceAll("&quot;", '"') ?? "";
    expect(JSON.parse(value)).toEqual({ text: false, links: true, files: ["image/*", "text/csv"], maxFiles: 10 });
  });

  test("Android: no filter for several files where the app takes one, or none", () => {
    expect(filters(androidIncoming({ share: { files: ["image/*"], maxFiles: 1 } }).activity)).toEqual([
      { action: "android.intent.action.SEND", types: ["image/*"] },
    ]);
    expect(filters(androidIncoming({ share: { text: true } }).activity)).toEqual([
      { action: "android.intent.action.SEND", types: ["text/plain"] },
    ]);
    expect(androidIncoming(undefined)).toEqual({ activity: [], application: [] });
  });
});
