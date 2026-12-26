import { SignalSandbox } from "./signalSandbox";
import { publishTestBaseEnv, testBaseEnvOf } from "./testBaseEnv";

export const isUiTest = /\.ui\.test\.tsx?$/.test(Bun.main);

if (isUiTest) {
  SignalSandbox.install();
  const { registerPage } = await import("./ui/registerPage");
  await registerPage();
  publishTestBaseEnv(testBaseEnvOf(process.env.AKAN_TEST_TARGET_NAME ?? "test"));
  process.env.AKAN_PUBLIC_RENDER_ENV ??= "ssr";
  //? In this order: React is watched from its first import on, and the client reads the page and env as it loads.
  await import("./ui/watchedReact");
  const { TestPage } = await import("./ui/TestPage");
  await TestPage.open();
}
