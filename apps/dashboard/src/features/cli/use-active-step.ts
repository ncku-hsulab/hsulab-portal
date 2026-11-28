import { useEffect, useRef, useState } from "react";

/**
 * Which of `count` sections sits in the middle band of the viewport; -1 until one has.
 * Attach `register(index)` as each section's ref.
 */
export function useActiveStep(count: number) {
  const nodes = useRef<(HTMLElement | null)[]>([]);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = nodes.current.indexOf(entry.target as HTMLElement);
          if (index >= 0) setActive(index);
        }
      },
      // A thin band across the centre: a section is active while it crosses the middle.
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const node of nodes.current.slice(0, count)) if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [count]);

  const register = (index: number) => (node: HTMLElement | null) => {
    nodes.current[index] = node;
  };
  return { active, register };
}
