"use client";
import { router } from "akanjs/client";
import { useEffect, useState } from "react";

interface GrowingRoomProps {
  className?: string;
  id: string;
}
/** A room most of which comes after its first drawing, and which writes its own address where the test asks for that. */
export const GrowingRoom = ({ className, id }: GrowingRoomProps) => {
  const [isGrown, setIsGrown] = useState(false);
  useEffect(() => {
    const { __e2eGrowsMs: ms = 150 } = globalThis as { __e2eGrowsMs?: number };
    const timer = setTimeout(() => setIsGrown(true), ms);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const { __e2eWritesMs: ms } = globalThis as { __e2eWritesMs?: number };
    if (!ms) return;
    let written = 0;
    const write = () => router.replace(`/e2e/stay/growing/${id}?written=${(written += 1)}`, { shallow: true });
    const timer = setInterval(write, ms);
    return () => clearInterval(timer);
  }, [id]);
  return (
    <section className={className}>
      <output data-e2e="item-id">{id}</output>
      <div className={isGrown ? "h-[600vh]" : "h-[150vh]"} />
    </section>
  );
};
