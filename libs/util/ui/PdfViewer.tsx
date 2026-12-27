"use client";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { usePage } from "@libs/util/client";
import { useNearPages } from "@libs/util/webkit";
import { cn, resolveServerUrl } from "akanjs/client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { BiChevronLeft, BiChevronRight } from "react-icons/bi";

import { fillPdfBuiltIns } from "./pdfViewer.util";

//? Served from libs/util/public: the bundler emits no worker file, and pdf.js refuses a worker of another version.
const pdfWorkerSrc = "/libs/util/pdf.worker.min.mjs";
//? iOS WebKit draws nothing on a canvas past 16,777,216 pixels, so a zoomed page lowers its pixel ratio to stay under.
const canvasPixelCap = 16_000_000;
const pixelRatioOf = (width: number, height: number) =>
  Math.min(window.devicePixelRatio || 1, Math.sqrt(canvasPixelCap / Math.max(width * height, 1)));

interface ScrollPagesProps {
  Page: typeof import("react-pdf").Page;
  numPages: number;
  width: number;
  pageChange?: (page: number) => void;
  renderSuccess?: () => void;
}
const ScrollPages = ({ Page, numPages, width, pageChange, renderSuccess }: ScrollPagesProps) => {
  const { isNear, first, watchOf } = useNearPages();
  const [ratios, setRatios] = useState<Record<number, number>>({});
  useEffect(() => {
    pageChange?.(first + 1);
  }, [first]);
  return Array.from({ length: numPages }, (_, idx) => {
    const size = { width, height: width * (ratios[idx] ?? ratios[0] ?? Math.SQRT2) };
    return (
      <div key={idx} ref={watchOf(idx)} className="shrink-0">
        {isNear(idx) ? (
          <Page
            pageNumber={idx + 1}
            width={width}
            devicePixelRatio={pixelRatioOf(size.width, size.height)}
            className="overflow-hidden rounded-lg shadow-sm"
            loading={<div style={size} />}
            onLoadSuccess={({ originalWidth, originalHeight }) => {
              const ratio = originalHeight / originalWidth;
              setRatios((prev) => (prev[idx] === ratio ? prev : { ...prev, [idx]: ratio }));
            }}
            onRenderSuccess={() => {
              renderSuccess?.();
            }}
          />
        ) : (
          <div className="rounded-lg bg-muted shadow-sm" style={size} />
        )}
      </div>
    );
  });
};

export interface PdfViewerProps {
  className?: string;
  file: string;
  isScroll?: boolean;
  scale?: number;
  fitWidth?: number;
  navigation?: ({ numPages, currentPage }: { numPages: number; currentPage: number }) => ReactNode;
  loadSuccess?: ({ numPages }: { numPages: number }) => void;
  pageChange?: (page: number) => void;
  renderSuccess?: () => void;
}

export const PdfViewer = ({
  className,
  file: address,
  isScroll = false,
  scale = 1,
  fitWidth = Number.POSITIVE_INFINITY,
  navigation,
  loadSuccess,
  pageChange,
  renderSuccess,
}: PdfViewerProps) => {
  const file = resolveServerUrl(address);
  const { l } = usePage();
  const [numPages, setNumPages] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const divRef = useRef<HTMLDivElement>(null);
  const [divWidth, setDivWidth] = useState(0);
  const [pdfComponents, setPdfComponents] = useState<{
    Document: typeof import("react-pdf").Document;
    Page: typeof import("react-pdf").Page;
  } | null>(null);

  useEffect(() => {
    fillPdfBuiltIns();
    import("react-pdf").then(({ Document, Page, pdfjs }) => {
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;
      setPdfComponents({ Document, Page });
    });
  }, []);

  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setDivWidth(entry.contentRect.width);
      }
    });

    if (divRef.current) {
      observer.observe(divRef.current);
    }

    return () => {
      observer.disconnect();
    };
  }, []);

  if (!pdfComponents) return <div className={cn(isScroll && "overflow-auto", className)} ref={divRef} />;
  const { Document, Page } = pdfComponents;

  if (isScroll)
    return (
      <div className={cn("overflow-auto", className)} ref={divRef}>
        <Document
          file={file}
          className="flex flex-col items-center-safe gap-3"
          onLoadSuccess={({ numPages }) => {
            setNumPages(numPages);
            loadSuccess?.({ numPages });
          }}
        >
          <ScrollPages
            Page={Page}
            numPages={numPages}
            width={Math.min(divWidth, fitWidth) * scale}
            pageChange={pageChange}
            renderSuccess={renderSuccess}
          />
        </Document>
      </div>
    );

  return (
    <div className={className} ref={divRef}>
      <Document
        file={file}
        onLoadSuccess={({ numPages }) => {
          setNumPages(numPages);
          loadSuccess?.({ numPages });
        }}
      >
        <Page
          pageNumber={currentPage}
          width={divWidth}
          devicePixelRatio={pixelRatioOf(divWidth, divWidth * Math.SQRT2)}
          onRenderSuccess={() => {
            renderSuccess?.();
          }}
        />
      </Document>
      {navigation ? (
        navigation({ numPages, currentPage })
      ) : (
        <div className="my-4 flex w-full items-center justify-center gap-4">
          <button
            type="button"
            aria-label={l("util.back")}
            onClick={() => {
              setCurrentPage(currentPage - 1);
            }}
            disabled={currentPage <= 1}
            className={currentPage <= 1 ? "cursor-not-allowed opacity-30" : "cursor-pointer opacity-100"}
          >
            <BiChevronLeft className="text-3xl" />
          </button>
          <span>
            {currentPage} / {numPages}
          </span>
          <button
            type="button"
            aria-label={l("util.next")}
            onClick={() => {
              setCurrentPage(currentPage + 1);
            }}
            disabled={currentPage >= numPages}
            className={currentPage >= numPages ? "cursor-not-allowed opacity-30" : "cursor-pointer opacity-100"}
          >
            <BiChevronRight className="text-3xl" />
          </button>
        </div>
      )}
    </div>
  );
};
