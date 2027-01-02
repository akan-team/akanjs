import { describe, expect, test } from "bun:test";
import { Int, Upload } from "akanjs/base";
import { buildEndpoint } from "./endpointInfo";
import { Public } from "./guards";
import { HttpExecutionContext } from "./httpExecutionContext";

const oneFile = buildEndpoint
  .mutation(String, { guards: [Public], fileUpload: true })
  .body("file", Upload)
  .exec(() => "ok");
const optionalFile = buildEndpoint
  .mutation(String, { guards: [Public], fileUpload: true })
  .body("file", Upload, { nullable: true })
  .exec(() => "ok");
const fileList = buildEndpoint
  .mutation(String, { guards: [Public], fileUpload: true })
  .body("files", [Upload])
  .exec(() => "ok");

const fileWithCounts = buildEndpoint
  .mutation(String, { guards: [Public], fileUpload: true })
  .body("file", Upload)
  .body("copies", Int)
  .body("title", String)
  .body("until", Date, { nullable: true })
  .body("pages", [Int], { nullable: true })
  .exec(() => "ok");

const formOf = (...parts: [name: string, value: string | File][]) => {
  const form = new FormData();
  for (const [name, value] of parts) form.append(name, value);
  return form;
};
const argsOf = async (
  info: typeof oneFile | typeof optionalFile | typeof fileList | typeof fileWithCounts,
  body?: FormData,
) =>
  await new HttpExecutionContext(
    new Request("http://localhost/api/upload", { method: "POST", body }) as Bun.BunRequest,
  ).getArgs(info);
const file = new File(["abc"], "a.txt");

describe("Upload arguments", () => {
  test("a file part reaches the handler as a File", async () => {
    const [single] = await argsOf(oneFile, formOf(["file", file]));
    expect(single).toBeInstanceOf(File);
    expect(await (single as File).text()).toBe("abc");
    const [many] = await argsOf(fileList, formOf(["files", file], ["files", new File([], "")]));
    expect((many as File[]).map(({ size }) => size)).toEqual([3, 0]);
  });

  test("a part that is text is refused, alone and inside a list", async () => {
    const refusal = { error: "base.error.invalidArgument", statusCode: 400 };
    await expect(argsOf(oneFile, formOf(["file", "just text"]))).rejects.toMatchObject({
      ...refusal,
      data: { name: "file" },
    });
    await expect(argsOf(optionalFile, formOf(["file", "null"]))).rejects.toMatchObject(refusal);
    await expect(argsOf(fileList, formOf(["files", "text"], ["files", file]))).rejects.toMatchObject({
      ...refusal,
      data: { name: "files" },
    });
  });

  test("a missing file is refused unless the argument is nullable", async () => {
    const refusal = { error: "base.error.requiredArgument", statusCode: 400, data: { name: "file" } };
    await expect(argsOf(oneFile, formOf(["other", "x"]))).rejects.toMatchObject(refusal);
    await expect(argsOf(oneFile)).rejects.toMatchObject(refusal);
    expect(await argsOf(optionalFile, formOf(["other", "x"]))).toEqual([undefined]);
    expect(await argsOf(optionalFile)).toEqual([undefined]);
  });

  test("a form without a file is an empty list, which a multipart body has no other way to say", async () => {
    expect(await argsOf(fileList, formOf(["other", "x"]))).toEqual([[]]);
    await expect(argsOf(fileList)).rejects.toMatchObject({ error: "base.error.requiredArgument", statusCode: 400 });
  });

  test("a box left empty in the form is no value: null where the argument is nullable, refused where it is not", async () => {
    const boxes = (copies: string) =>
      formOf(["file", file], ["copies", copies], ["title", ""], ["until", ""], ["pages", ""]);
    expect((await argsOf(fileWithCounts, boxes("2"))).slice(1)).toEqual([2, "", null, null]);
    await expect(argsOf(fileWithCounts, boxes(""))).rejects.toMatchObject({
      error: "base.error.requiredArgument",
      statusCode: 400,
      data: { name: "copies" },
    });
  });
});
