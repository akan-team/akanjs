"use client";
import { cn, ShellState, usePage } from "akanjs/client";
import { isThenable, type TextData } from "akanjs/common";
import type React from "react";
import { type ButtonHTMLAttributes, type ComponentType, createElement, useRef, useState } from "react";
import { agentAttrs } from "./agentAttrs";
import { announce } from "./announce";
import { useFocusHandOver } from "./focusables";
import { Icon } from "./Icon";
import { buttonRecipe, type ButtonVariants } from "./recipe";
import { useUiOverride, useUiRecipe } from "./UiOverride";

export { type ButtonVariants, buttonRecipe };

export type ButtonProps<Result> = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> &
  ButtonVariants & {
    /** Returning a promise opts into the pending/success states; `onError` shows a localized error without throwing. */
    onClick?: (
      e: React.MouseEvent<HTMLButtonElement>,
      { onError }: { onError: (error: string, data?: TextData) => void },
    ) => Promise<Result> | Result;
    /** Called after the brief success state, unless the page has changed by then, by the person or by `onClick` itself:
     *  a click that navigates closes its dialog in `onClick`. */
    onSuccess?: (result: Result) => void;
    /** `hold` (default) fades a bare indicator over the children; `replace` cross-fades to a labelled one and sizes
     *  the box to the wider label. Either way the box never resizes. */
    loadingMode?: "hold" | "replace";
    /** Whether a message passed to `onError` renders under the button. A thrown error is left to its thrower. */
    showError?: boolean;
  };

// A solid `currentColor` disc with the tick punched out, so it takes the variant's own foreground/background pair:
// any fixed token vanishes on some variant, and a tinted halo lowered the tick's contrast.
const successIconClass = "animate-checkIn text-[1.15em]";

// Must outlast the 340ms `checkIn` entrance, or a completed action reads as "nothing happened".
const successDwellMs = 700;

const DefaultButton = <Result = unknown,>({
  className,
  variant,
  size,
  shape,
  outline,
  type = "button",
  loadingMode = "hold",
  showError = true,
  children,
  onClick,
  onSuccess,
  ...rest
}: ButtonProps<Result>) => {
  const { l } = usePage();
  const recipe = useUiRecipe("button") ?? buttonRecipe;
  // `shown` is tracked apart from `mode`: the overlay fades on opacity, and deriving it flashed the spinner after success.
  const [state, setState] = useState<{
    mode: "idle" | "loading" | "success" | "error";
    error: string | null;
    data?: TextData;
    shown: "loading" | "success";
  }>({ mode: "idle", error: null, shown: "loading" });
  const buttonRef = useRef<HTMLButtonElement>(null);
  useFocusHandOver(buttonRef);
  const busy = state.mode === "loading" || state.mode === "success";
  //? At rest it is only out of sight, and a turning icon there has the browser compute styles for every frame.
  const spinnerClass = cn("animate-spin", !busy && "[animation-play-state:paused]");
  return (
    <>
      <button
        ref={buttonRef}
        type={type}
        className={recipe(
          { variant, size, shape, outline },
          // `relative` stays out of the recipe (raw `buttonRecipe()` calls need none).
          cn(loadingMode === "hold" && "relative", className),
        )}
        // A `disabled` button drops the keyboard's focus to the page, so a busy one swallows its clicks instead.
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        {...rest}
        {...agentAttrs(onClick)}
        onClick={(e) => {
          if (busy) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (!onClick) return;
          const { pathname } = ShellState.get();
          let errored = false;
          let keepBack = () => undefined as void;
          const result = onClick(e, {
            onError: (error, data) => {
              errored = true;
              keepBack();
              setState((s) => ({ ...s, mode: "error", error, data }));
            },
          });
          if (!isThenable(result)) return;
          if (!errored) {
            setState({ mode: "loading", error: null, shown: "loading" });
            keepBack = announce(l("base.processing"));
          }
          void (async () => {
            try {
              const awaited = (await result) as Result;
              if (errored) return;
              setState({ mode: "success", error: null, shown: "success" });
              announce(l("base.processed"));
              setTimeout(() => {
                // Spread so `shown` survives: the overlay keeps the check while it fades out.
                setState((s) => ({ ...s, mode: "idle", error: null }));
                if (ShellState.get().pathname === pathname) onSuccess?.(awaited);
              }, successDwellMs);
            } catch {
              if (errored) return;
              keepBack();
              // The thrower already surfaced the error; `shown` stays "loading" so a failure never flashes a check.
              setState((s) => ({ ...s, mode: "idle", error: null }));
            }
          })();
        }}
      >
        {loadingMode === "replace" ? (
          // One grid cell for both labels fixes the box at the wider one; `place-items-center` keeps the narrower centred.
          <span className="grid place-items-center">
            <span
              className={cn(
                "col-start-1 row-start-1 flex items-center gap-2 transition-opacity duration-200",
                busy && "opacity-0",
              )}
            >
              {children}
            </span>
            <span
              aria-hidden={!busy}
              className={cn(
                "col-start-1 row-start-1 flex items-center gap-2 transition-opacity duration-200",
                busy ? "opacity-100" : "opacity-0",
              )}
            >
              {state.shown === "success" ? (
                <>
                  <Icon.CheckCircleFill className={successIconClass} /> {l("base.processed")}
                </>
              ) : (
                <>
                  <Icon.Loading className={spinnerClass} /> {l("base.processing")}
                </>
              )}
            </span>
          </span>
        ) : (
          <>
            {/* Children keep their box while hidden, so the button's measured size never changes. */}
            <span className={cn("inline-flex items-center gap-2 transition-opacity duration-200", busy && "opacity-0")}>
              {children}
            </span>
            <span
              aria-hidden={!busy}
              className={cn(
                "absolute inset-0 flex items-center justify-center transition-opacity duration-200",
                busy ? "opacity-100" : "pointer-events-none opacity-0",
              )}
            >
              {state.shown === "success" ? (
                <Icon.CheckCircleFill className={successIconClass} />
              ) : (
                <Icon.Loading className={spinnerClass} />
              )}
            </span>
          </>
        )}
      </button>
      {showError && state.error ? (
        <span role="alert" className="mt-1 block text-center text-xs text-destructive">
          {l(state.error as "base.error", state.data)}
        </span>
      ) : null}
    </>
  );
};

/** A promise returned from `onClick` shows a pending indicator, then a brief success state. */
export const Button = <Result = unknown,>(props: ButtonProps<Result>) => {
  const Override = useUiOverride("Button");
  const Impl = (Override ?? DefaultButton) as unknown as ComponentType<ButtonProps<Result>>;
  return createElement(Impl, props);
};
