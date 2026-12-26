"use client";
import { Link } from "akanjs/ui";
import { useEffect, useState } from "react";

/** Sections a link names, with parts that come late: one above both, and the second section itself. */
export const SectionProbe = () => {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timers = [1_200, 2_400].map((ms, idx) => setTimeout(() => setStep(idx + 1), ms));
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <main data-e2e-probe="sections" data-step={step}>
      <div className="h-screen pt-48">
        <Link href="#first">
          <span data-e2e="to-first">to the first section</span>
        </Link>
      </div>
      {step > 1 ? <div className="h-96">a part that came late</div> : null}
      <h2 id="first" className="scroll-mt-10">
        first
      </h2>
      <div className="h-[150vh]" />
      {step > 0 ? <h2 id="두번째">second</h2> : null}
      <div className="h-[150vh]" />
    </main>
  );
};
