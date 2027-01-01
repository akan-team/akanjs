"use client";
import { usePage } from "akanjs/client";
import { useBodyScrollLock, useEscapeKey } from "akanjs/webkit";
import { useRef } from "react";
import { BiX } from "react-icons/bi";

import { buttonRecipe } from "../Button";
import { keepTabInside, useFocusInside } from "../focusables";
import { overlayZ, useOverlayLayerProps } from "../overlayLayer";
import type { Barcode, BarcodeFormat } from "./barcodeFormats";
import { Scanner } from "./Scanner";
import { scanTexts } from "./scanTexts";

interface ScanScreenProps {
  formats?: readonly BarcodeFormat[];
  onDone: (code: Barcode | null) => void;
}

/** What `scan()` opens over the whole page, until one code is read or the person closes it. */
export const ScanScreen = ({ formats, onDone }: ScanScreenProps) => {
  const { l } = usePage();
  const panelRef = useRef<HTMLDivElement>(null);
  const overlayLayerProps = useOverlayLayerProps(true);
  useBodyScrollLock(true);
  useEscapeKey(true, () => onDone(null));
  useFocusInside(true, panelRef);
  return (
    <div
      {...overlayLayerProps}
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={l.trans(scanTexts.scan)}
      tabIndex={-1}
      className="fixed inset-0 bg-black focus:outline-hidden"
      style={{ zIndex: overlayZ.modal }}
      onKeyDown={(event) => keepTabInside(event, panelRef.current)}
    >
      <Scanner className="size-full" formats={formats} onScan={onDone}>
        <div className="pointer-events-none absolute inset-0 m-auto aspect-square w-3/4 max-w-80 rounded-3xl border-4 border-white/80" />
      </Scanner>
      <button
        type="button"
        aria-label={l("base.close")}
        className={buttonRecipe(
          { variant: "secondary", size: "icon" },
          "absolute top-[calc(max(var(--akan-top-safe-area,0px),env(safe-area-inset-top,0px))+1rem)] inset-e-4 rounded-full",
        )}
        onClick={() => onDone(null)}
      >
        <BiX className="text-xl" />
      </button>
    </div>
  );
};
