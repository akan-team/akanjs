"use client";
import { cn, usePage } from "akanjs/client";
import type { ReactNode } from "react";
import { BiChevronLeft, BiChevronRight, BiDotsHorizontalRounded } from "react-icons/bi";

import { buttonRecipe } from "./Button";
import { createOverridable, useUiRecipe } from "./UiOverride";

export interface PaginationProps {
  /** 1-based. */
  currentPage: number;
  total: number;
  /** Called with the 1-based page. */
  onPageSelect: (page: number) => void;
  itemsPerPage: number;
  /** Placeholder for a pager with no pages. */
  empty?: ReactNode;
  /** The mark inside the step-back control; the button itself stays the framework's. */
  prev?: ReactNode;
  next?: ReactNode;
  /** Stands in for the pages a long pager skips. */
  ellipsis?: ReactNode;
  classNames?: {
    className?: string;
    activePageNumClassName?: string;
    pageNumClassName?: string;
  };
  /** Tells one pager from another on the same page. */
  "aria-label"?: string;
}

export const DefaultPagination = ({
  currentPage,
  total,
  onPageSelect,
  itemsPerPage,
  empty,
  prev,
  next,
  ellipsis,
  classNames,
  "aria-label": ariaLabel,
}: PaginationProps) => {
  const { l } = usePage();
  const recipe = useUiRecipe("button") ?? buttonRecipe;
  const totalPages = Math.ceil(total / (itemsPerPage || 1));
  const pageNumbers = new Array(totalPages).fill("").map((_, i) => String(i + 1));
  let displayNumbers = pageNumbers;
  if (totalPages > 10) {
    if (currentPage < 5) {
      displayNumbers = pageNumbers.slice(0, 5).concat(["...", String(totalPages)]);
    } else if (currentPage >= 5 && currentPage <= totalPages - 4) {
      displayNumbers = [
        "1",
        "...",
        ...pageNumbers.slice(Number(currentPage) - 3, Number(currentPage) + 2),
        "...",
        String(totalPages),
      ];
    } else {
      displayNumbers = ["1", "...", ...pageNumbers.slice(-5)];
    }
  }

  //? A `disabled` button drops the keyboard's focus to the page, and the step that reached the last one is such a press.
  const stepTo = (page: number) => {
    const isOut = page < 1 || page > totalPages;
    return {
      "aria-disabled": isOut || undefined,
      className: recipe({ variant: "ghost", size: "icon" }, isOut && "pointer-events-none opacity-50"),
      onClick: () => {
        if (!isOut) onPageSelect(page);
      },
    };
  };
  if (total <= 0) return empty || null;
  return (
    <div
      role="navigation"
      aria-label={ariaLabel ?? l("base.pages")}
      className={cn("flex max-w-full items-center justify-center gap-1", classNames?.className)}
    >
      <button {...stepTo(currentPage - 1)} aria-label={l("base.previousPage")} type="button">
        {prev ?? <BiChevronLeft />}
      </button>
      {displayNumbers.map((pageNum, index) => {
        if (pageNum === "...")
          return (
            <span className="flex size-9 items-center justify-center text-foreground/60" key={`skipped-${index}`}>
              {ellipsis ?? <BiDotsHorizontalRounded />}
            </span>
          );
        const isCurrent = Number(pageNum) === currentPage;
        return (
          <button
            aria-current={isCurrent ? "page" : undefined}
            className={
              isCurrent
                ? recipe({ variant: "primary", size: "icon" }, classNames?.activePageNumClassName)
                : recipe({ variant: "ghost", size: "icon" }, ["text-foreground/60", classNames?.pageNumClassName])
            }
            key={pageNum}
            onClick={() => {
              onPageSelect(Number(pageNum));
            }}
            type="button"
          >
            {pageNum}
          </button>
        );
      })}
      <button {...stepTo(currentPage + 1)} aria-label={l("base.nextPage")} type="button">
        {next ?? <BiChevronRight />}
      </button>
    </div>
  );
};

export const Pagination = /* @__PURE__ */ createOverridable("Pagination", DefaultPagination);
