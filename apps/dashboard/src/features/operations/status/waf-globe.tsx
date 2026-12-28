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
  const rotation = useRef(0);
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
        size: 0.03 + 0.05 * Math.sqrt(g.total / groups[0]!.total),
        color: g.blocked ? [1, 0.31, 0.05] : [0.01, 0.42, 0.94],
      });
    }
    let phi =
      rotation.current + (3 * Math.PI) / 2 - ((markers[0]?.location[1] ?? 121) * Math.PI) / 180;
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
      dark: 0,
      shading: 0.32,
      mapColor: [0.08, 0.38, 0.44],
      mapFade: 0.22,
      markerElevation: 0.008,
      markerSurface: 0.35,
      diffuse: 1.5,
      mapSamples: 18000,
      mapBrightness: 2.8,
      baseColor: [0.86, 0.95, 0.98],
      markerColor: [1, 0.31, 0.05],
      glowColor: [0.85, 0.94, 0.98],
      markers,
    });
    let last = performance.now();
    const timer =
      reduced || paused
        ? undefined
        : window.setInterval(() => {
            const now = performance.now();
            if (!document.hidden) {
              const step = Math.min(now - last, 100) * 0.00014;
              rotation.current += step;
              phi += step;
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
