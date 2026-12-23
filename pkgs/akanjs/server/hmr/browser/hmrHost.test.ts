import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { until } from "../../../test/until";
import { reloadOnceServed } from "./hmrHost";

const ownLocation = Object.getOwnPropertyDescriptor(globalThis, "location");

afterEach(() => {
  mock.restore();
  if (ownLocation) Object.defineProperty(globalThis, "location", ownLocation);
  else Reflect.deleteProperty(globalThis, "location");
});

test("a dev page reloads once the restarted server answers, not onto the one still answering while it stops", async () => {
  const reload = mock();
  Object.defineProperty(globalThis, "location", { value: { reload }, configurable: true });
  const answers = [true, false, false, true];
  const asked = spyOn(globalThis, "fetch").mockImplementation((async () => {
    if (answers.shift() ?? true) return new Response("starting", { status: 503 });
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch);

  void reloadOnceServed();
  await until(() => asked.mock.calls.length === 4);
  expect(reload).not.toHaveBeenCalled();
  await until(() => reload.mock.calls.length > 0);
  expect(asked).toHaveBeenCalledTimes(5);
});
