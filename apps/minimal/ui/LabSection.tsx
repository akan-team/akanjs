import type { ReactNode } from "react";

export const LabSection = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <section className="border-t border-border px-5 py-6">
    <div className="mb-4">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      {note ? <p className="mt-0.5 text-sm text-foreground/60">{note}</p> : null}
    </div>
    {children}
  </section>
);
