import { useEffect, useRef, useState } from "react";
import { useInView, useReducedMotion } from "motion/react";
import createGlobe, { type Marker } from "cobe";
// Natural Earth 1:50m admin-0 label points, public domain. No client coordinates.
import points from "./waf-coordinates.json";

export default function WafGlobe({
  groups,
}: {
  groups: { key: string; total: number; blocked: number }[];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const visible = useInView(ref);
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !visible || failed) return;
    const markers: Marker[] = [];
    for (const g of groups) {
      const point = points[g.key as keyof typeof points];
      if (!point) continue;
      markers.push({
        location: [point[0]!, point[1]!],
        size: 0.035 + 0.065 * Math.sqrt(g.total / groups[0]!.total),
        color: g.blocked ? [1, 0.39, 0.08] : [0.05, 0.64, 1],
      });
    }
    let phi = (3 * Math.PI) / 2 - ((markers[0]?.location[1] ?? 121) * Math.PI) / 180;
    const theta = 0.3;
    if (!canvas.getContext("webgl2", { alpha: true, antialias: true })) {
      setFailed(true);
      return;
    }
    const globe = createGlobe(canvas, {
      width: 540,
      height: 540,
      devicePixelRatio: 1,
      phi,
      theta,
      dark: 1,
      diffuse: 1.5,
      mapSamples: 12500,
      mapBrightness: 5,
      baseColor: [0.14, 0.24, 0.39],
      markerColor: [1, 0.39, 0.08],
      glowColor: [0.49, 0.68, 0.83],
      markers,
    });
    let last = performance.now();
    const timer =
      reduced || paused
        ? undefined
        : window.setInterval(() => {
            const now = performance.now();
            if (!document.hidden) {
              phi += Math.min(now - last, 100) * 0.00018;
              globe.update({ phi });
            }
            last = now;
          }, 50);
    return () => {
      window.clearInterval(timer);
      globe.destroy();
    };
  }, [visible, failed, paused, reduced, groups]);
  if (failed) return <p className="text-center text-sm">{groups.length} 個國家或地區</p>;
  return (
    <div className="mx-auto w-full max-w-64 text-center">
      <canvas ref={ref} aria-hidden="true" className="aspect-square w-full" />
      {!reduced && (
        <button
          className="rounded-lg px-3 py-2 text-xs text-muted-foreground"
          type="button"
          onClick={() => setPaused((v) => !v)}
        >
          {paused ? "繼續旋轉" : "暫停旋轉"}
        </button>
      )}
    </div>
  );
}
