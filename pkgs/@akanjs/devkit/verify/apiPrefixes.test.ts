import { expect, test } from "bun:test";
import { ApiPrefixes } from "./apiPrefixes";

const prefixesOf = (text: string) => {
  const { prefix, websocketPrefix, line } = new ApiPrefixes(text);
  return [prefix, websocketPrefix, line];
};

test.each([
  ["export default {};", ["/api", "/ws", 1]],
  ['export default { api: { prefix: "backend/" } } satisfies AppConfig;', ["/backend", "/ws", 1]],
  [
    'const config: AppConfig = {\n  api: { prefix: "/v2", websocketPrefix: "/socket" },\n};\nexport default config;',
    ["/v2", "/socket", 2],
  ],
  [
    'const config: AppConfig = () => ({ api: { websocketPrefix: "/socket" } });\nexport default config;',
    ["/api", "/socket", 1],
  ],
  ['export default { api: { prefix: base, websocketPrefix: "/socket" } };', [null, "/socket", 1]],
  ["export default { api: { ...shared } };", [null, null, 1]],
  ["export default { ...shared };", [null, null, 1]],
  ["export default { api };", [null, null, 1]],
  ["export default defineConfig({});", [null, null, 1]],
])("reads the prefixes of %j", (text, expected) => {
  expect(prefixesOf(text)).toEqual(expected);
});

test("a prefix that one side works out is not compared", () => {
  const [plain, workedOut] = ['{ prefix: "/v2" }', "{ prefix: base }"].map(
    (api) => new ApiPrefixes(`export default { api: ${api} };`),
  ) as [ApiPrefixes, ApiPrefixes];
  expect(plain.problemSince(workedOut)).toBeNull();
  expect(workedOut.problemSince(plain)).toBeNull();
  expect(plain.problemSince(new ApiPrefixes("export default {};"))?.option).toBe("api.prefix");
});
