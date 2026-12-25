import { readFileSync } from "node:fs";

/** Waits until the test has read `text` of the page being drawn. */
export const untilSent = async (text: string) => {
  while (!readFileSync(process.env.AKAN_TEST_SENT_FILE ?? "", "utf8").includes(text)) await Bun.sleep(5);
};
