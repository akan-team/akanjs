import path from "node:path";
import { use } from "react";
import { forwardedVisitorHeaders } from "../fetch/client/requestScope";
import { untrackedHeaders } from "../fetch/requestStorage";

/** Asks this app's own server who is calling, as a page's `fetch` does, and leaves the answer for the test to read. */
export const askOwnServer = async (as: string) => {
  const headers = forwardedVisitorHeaders(untrackedHeaders());
  const answer = await fetch(`http://127.0.0.1:${process.env.PORT}/api/callerAddress`, { headers });
  await Bun.write(path.join(process.env.AKAN_TEST_PAGE_CALLS_DIR ?? "", `asked-${as}`), await answer.text());
  return as;
};

const asked = new Map<string, Promise<string>>();

export const PageCallsProbe = ({ label }: { label: string }) => {
  const answer = asked.get(label) ?? askOwnServer(`component-${label}`);
  asked.set(label, answer);
  return <b>{use(answer)}</b>;
};
