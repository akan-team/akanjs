"use client";
import { cn, isNativeApp, usePage } from "akanjs/client";
import { usePageActivity } from "akanjs/webkit";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BiBulb } from "react-icons/bi";

import { buttonRecipe } from "../Button";
import { type Barcode, type BarcodeFormat, barcodeFormats } from "./barcodeFormats";
import { forgetCameraDenial, isDeniedAgain } from "./cameraDenial";
import { type CameraProblem, CameraScan } from "./CameraScan";
import { scanTexts } from "./scanTexts";

const watchVisibility = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
};
const useIsShown = () =>
  useSyncExternalStore(
    watchVisibility,
    () => document.visibilityState === "visible",
    () => false,
  );

interface CameraNoticeProps {
  problem: CameraProblem;
  offersSettings: boolean;
}
const CameraNotice = ({ problem, offersSettings }: CameraNoticeProps) => {
  const { l } = usePage();
  const saysHow = problem === "denied" && (offersSettings || !isNativeApp());
  return (
    <div
      role="alert"
      className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-muted p-6 text-center text-foreground"
    >
      <p>
        {l.trans(scanTexts[problem])}
        {saysHow ? ` ${l.trans(scanTexts.allow)}` : null}
      </p>
      {offersSettings ? (
        <button
          type="button"
          className={buttonRecipe({ variant: "outline" })}
          onClick={() => {
            void import("akanjs/client/native/opener").then(({ opener }) => opener.openSettings());
          }}
        >
          {l("base.cameraDeniedSettings")}
        </button>
      ) : null}
    </div>
  );
};

export interface ScannerProps {
  className?: string;
  /** The codes to read, all of them when left out. Naming the ones you print is faster and misreads less. */
  formats?: readonly BarcodeFormat[];
  /** Called once for a code, and again after it was out of sight for two seconds. */
  onScan: (code: Barcode) => void;
  /** Called when the camera was refused, for example to offer a field to type into. */
  onDenied?: () => void;
  /** Lies over the camera's picture, such as a frame to aim with. */
  children?: ReactNode;
}

/** The camera inside the page, reading the codes it sees. It is off while the page is covered, hidden or gone. */
export const Scanner = ({ className, formats = barcodeFormats, onScan, onDenied, children }: ScannerProps) => {
  const { l } = usePage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanRef = useRef<CameraScan | null>(null);
  const callbacks = useRef({ onScan, onDenied });
  callbacks.current = { onScan, onDenied };
  const [notice, setNotice] = useState<CameraNoticeProps | null>(null);
  const [torch, setTorch] = useState<"none" | "off" | "on">("none");
  const isShown = useIsShown();
  const isOn = usePageActivity() === "current" && isShown;
  const formatNames = formats.join(" ");

  useEffect(() => {
    if (!isOn || !videoRef.current) return;
    const scan = new CameraScan({
      video: videoRef.current,
      formats: formatNames.split(" ") as BarcodeFormat[],
      onCode: (code) => callbacks.current.onScan(code),
      onStart: (hasTorch) => {
        setNotice(null);
        setTorch(hasTorch ? "off" : "none");
        void forgetCameraDenial();
      },
      onProblem: (problem) => {
        setTorch("none");
        setNotice({ problem, offersSettings: false });
        if (problem !== "denied") return;
        callbacks.current.onDenied?.();
        void isDeniedAgain().then((offersSettings) => setNotice({ problem, offersSettings }));
      },
    });
    scanRef.current = scan;
    void scan.start();
    return () => scan.stop();
  }, [isOn, formatNames]);

  return (
    <div className={cn("relative overflow-hidden bg-black", className)}>
      <video
        ref={videoRef}
        aria-label={l.trans(scanTexts.scan)}
        className="absolute inset-0 size-full object-cover"
        autoPlay
        muted
        playsInline
      />
      {children}
      {torch === "none" ? null : (
        <button
          type="button"
          aria-label={l.trans(scanTexts.light)}
          aria-pressed={torch === "on"}
          className={buttonRecipe(
            { variant: torch === "on" ? "primary" : "secondary", size: "icon" },
            "absolute inset-e-4 bottom-4 rounded-full",
          )}
          onClick={() => {
            const isLit = torch === "off";
            setTorch(isLit ? "on" : "off");
            void scanRef.current?.setTorch(isLit);
          }}
        >
          <BiBulb className="text-xl" />
        </button>
      )}
      {notice ? <CameraNotice {...notice} /> : null}
    </div>
  );
};
