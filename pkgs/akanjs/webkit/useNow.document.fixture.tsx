"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import type { ReactNode } from "react";
import { useNow } from "./useNow";

declare global {
  /** What the server's clock shows while it draws. */
  var nowOnServer: number | undefined;
}

const Now = ({ now }: { now: Dayjs }) => <p data-day={now.format("D")}>{now.format("D HH:mm:ss")}</p>;
const Counting = () => <Now now={useNow({ every: 1_000 })} />;
const Today = () => <p data-day={useNow().format("D")}>by the page</p>;
const ByTheClock = () => <p data-day={dayjs(globalThis.nowOnServer).format("D")}>by the clock</p>;

export const NowDocument = (): ReactNode => (
  <html>
    <head>
      <title>now</title>
    </head>
    <body>
      <Counting />
      <Today />
      <ByTheClock />
    </body>
  </html>
);
