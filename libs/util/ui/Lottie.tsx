"use client";
import { resolveServerUrl } from "akanjs/client";
import { lazy } from "akanjs/webkit";
import { useEffect, useState } from "react";

const ReactLottiePlayer = lazy(() => import("react-lottie-player"), { ssr: false });

interface LottieProps {
  path: string;
  width?: number;
  height?: number;
  loop?: boolean;
  className?: string;
}

export const Lottie = ({ path, width = 200, height = 200, loop = true, className = "" }: LottieProps) => {
  const [animationData, setAnimationData] = useState<object | null>(null);

  useEffect(() => {
    const fetchData = async () => {
      const response = await fetch(resolveServerUrl(path));
      const data = (await response.json()) as object;
      setAnimationData(data);
    };
    void fetchData();
  }, []);

  if (!animationData) return null;
  return (
    <ReactLottiePlayer className={className} loop={loop} animationData={animationData} play style={{ width, height }} />
  );
};
