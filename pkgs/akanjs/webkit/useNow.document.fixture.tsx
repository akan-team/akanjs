"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import { type ReactNode, Suspense, use } from "react";
import { lazy } from "./lazy";
import { useNow } from "./useNow";

declare global {
  /** What the server's clock shows while it draws. */
  var nowOnServer: number | undefined;
  /** What brings the browser the late parts, whose HTML the server has long drawn. */
  var nowPartsAreIn: Promise<void> | undefined;
}

const Now = ({ now }: { now: Dayjs }) => <p data-day={now.format("D")}>{now.format("D HH:mm:ss")}</p>;
const Counting = () => <Now now={useNow({ every: 1_000 })} />;
const Today = () => <p data-day={useNow().format("D")}>by the page</p>;
const ByTheClock = () => <p data-day={dayjs(globalThis.nowOnServer).format("D")}>by the clock</p>;
const Field = ({ day }: { day: string }) => <input data-day={day} aria-label="late" />;
const Rows = ({ day }: { day: string }) => {
  if (globalThis.nowPartsAreIn) use(globalThis.nowPartsAreIn);
  return <Field day={day} />;
};
const loadField = async () => {
  await globalThis.nowPartsAreIn;
  return { default: Field };
};
export const Code = lazy(loadField, { suspense: true, loading: () => <i>loading</i> });
const LateParts = () => {
  const day = useNow().format("D");
  return (
    <>
      <Suspense fallback={<i>loading</i>}>
        <Rows day={day} />
      </Suspense>
      <Code day={day} />
    </>
  );
};

export const NowDocument = (): ReactNode => (
  <html>
    <head>
      <title>now</title>
    </head>
    <body>
      <Counting />
      <Today />
      <ByTheClock />
      <LateParts />
    </body>
  </html>
);
