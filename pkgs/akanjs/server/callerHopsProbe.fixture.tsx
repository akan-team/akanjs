import { use } from "react";
import { forwardedVisitorHeaders } from "../fetch/client/requestScope";
import { untrackedHeaders } from "../fetch/requestStorage";

/** What this app's own server answers a render's call, as an attribute's worth of text. */
export const askOwnServer = async (visitor: Pick<Map<string, string>, "get">) => {
  const url = `http://127.0.0.1:${process.env.PORT}/api/callerAddresses`;
  const answer = await fetch(url, { headers: forwardedVisitorHeaders(visitor) });
  return Buffer.from(await answer.text()).toString("base64url");
};

const asked = new Map<string, Promise<string>>();

export const CallerHopsProbe = ({ label }: { label: string }) => {
  const answer = asked.get(label) ?? askOwnServer(untrackedHeaders());
  asked.set(label, answer);
  return <b>{`client:${use(answer)};`}</b>;
};
