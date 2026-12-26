import "../test/registerDom";
import { describe, expect, mock, test } from "bun:test";
import { mountAsync } from "../ui/testHelpers.fixture";
import { useFetch } from "./useFetch";

interface ReaderProps {
  source: Promise<string>;
  onError: (error: string) => void;
}
const Reader = ({ source, onError }: ReaderProps) => {
  const { fulfilled, value } = useFetch(source, { onError });
  return <p>{fulfilled ? value : "waiting"}</p>;
};

const errorOf = async (reason: unknown) => {
  const onError = mock((_error: string) => undefined);
  const { container, unmount } = await mountAsync(<Reader source={Promise.reject(reason)} onError={onError} />);
  expect(container.textContent).toBe("waiting");
  unmount();
  return onError.mock.calls.flat();
};

describe("useFetch", () => {
  test("tells onError of a rejection whatever it carries, none at all included", async () => {
    expect(await errorOf(new Error("refused"))).toEqual(["Error: refused"]);
    expect(await errorOf("plain text")).toEqual(["Error: plain text"]);
    expect(await errorOf({ message: "from another copy" })).toEqual(["Error: from another copy"]);
    expect(await errorOf(undefined)).toEqual(["Error: undefined"]);
  });
});
