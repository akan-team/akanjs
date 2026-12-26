"use client";
import { router } from "akanjs/client";
import { Link } from "akanjs/ui";
import type { ReactNode } from "react";

interface LineProbeProps {
  className?: string;
  name: string;
  read: string;
  to: string;
  children?: ReactNode;
}
export const LineProbe = ({ className, name, read, to, children }: LineProbeProps) => (
  <section className={className} data-e2e-probe={name}>
    <output data-e2e="read">{read}</output>
    <input aria-label={name} data-e2e="typed" className="rounded-xl border border-border bg-background p-2" />
    <button type="button" data-e2e="refresh" onClick={() => router.refresh()}>
      refresh
    </button>
    <Link href={to}>
      <span data-e2e="next">next</span>
    </Link>
    {children}
    <div className="h-[200vh]" />
  </section>
);
