import { useEffect, useRef, useState } from "react";
import { useInView, useReducedMotion } from "motion/react";
import createGlobe, { type Marker, type Arc } from "cobe";
import { X } from "lucide-react";
// Natural Earth admin-0 label points. These represent countries, never devices.
import points from "./waf-coordinates.json";

type Group = { key: string; total: number; blocked: number };
const orange: [number, number, number] = [1, 0.31, 0.05],
  blue: [number, number, number] = [0.01, 0.42, 0.94];
const destination: [number, number] = [23, 120.2];
const rad = Math.PI / 180;

export default function WafGlobe({ groups }: { groups: Group[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const crosses = useRef(new Map<string, HTMLSpanElement>());
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const camera = useRef({ phi: 3.28, theta: 0.14 });
  const redraw = useRef<() => void>(() => {});
  const visible = useInView(ref);
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !visible || failed) return;
    if (!canvas.getContext("webgl2", { alpha: true, antialias: true })) {
      setFailed(true);
      return;
    }
    const markers: Marker[] = [],
      routes: { arc: Arc; blocked: boolean }[] = [];
    for (const g of groups) {
      const pt = points[g.key as keyof typeof points];
      if (!pt) continue;
      const location: [number, number] = [pt[0]!, pt[1]!];
      if (g.key === "TW") continue;
      markers.push({
        location,
        size: 0.024 + 0.04 * Math.sqrt(g.total / groups[0]!.total),
        color: g.blocked ? orange : blue,
      });
      if (g.blocked)
        routes.push({
          arc: { id: g.key, from: location, to: destination, color: orange },
          blocked: true,
        });
      if (g.total > g.blocked)
        routes.push({
          arc: { from: location, to: destination, color: blue },
          blocked: false,
        });
    }
    markers.push({ location: destination, size: 0.055, color: [0.01, 0.35, 0.29] });
    const holder = canvas.parentElement!;
    const globe = createGlobe(canvas, {
      width: 620,
      height: 620,
      devicePixelRatio: 1,
      ...camera.current,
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
      markerColor: orange,
      glowColor: [0.85, 0.94, 0.98],
      markers,
      arcWidth: 1.15,
      arcHeight: 0.42,
    });
    let time = 0,
      last = performance.now();
    const draw = () => {
      const now = performance.now();
      if (document.hidden) {
        last = now;
        return;
      }
      if (!reduced && !drag.current) time += Math.min(now - last, 100);
      last = now;
      const { phi, theta } = camera.current;
      canvas.setAttribute("aria-valuenow", String(Math.round((((phi / rad) % 360) + 360) % 360)));

      const arcs: Arc[] = routes.slice(0, 24).map(({ arc, blocked }, i) => {
        const phase = (time / 3100 + i * 0.381966) % 1;
        // COBE anchors each arc at t=0.5 and hides it when occluded.
        const stop = blocked ? 0.5 : 1;
        const end = reduced ? stop : Math.min(stop, phase / 0.74);
        const start = reduced ? 0 : Math.min(stop, Math.max(0, (phase - 0.29) / 0.71));
        const cross = arc.id ? crosses.current.get(arc.id) : null;
        if (cross) cross.hidden = end < stop || start >= stop;
        return { ...arc, progress: [start, end] };
      });
      globe.update({ phi, theta, arcs });
    };
    draw();
    const timer = reduced || !routes.length ? undefined : window.setInterval(draw, 50);
    const move = (event: PointerEvent) => {
      const start = drag.current;
      if (start?.id !== event.pointerId) return;
      camera.current.phi += (event.clientX - start.x) * 0.009;
      camera.current.theta = Math.max(
        -1.3,
        Math.min(1.3, camera.current.theta + (event.clientY - start.y) * 0.007),
      );
      start.x = event.clientX;
      start.y = event.clientY;
      draw();
    };
    canvas.addEventListener("pointermove", move);
    redraw.current = draw;
    return () => {
      window.clearInterval(timer);
      canvas.removeEventListener("pointermove", move);
      redraw.current = () => {};
      globe.destroy();
      if (canvas.parentElement !== holder) canvas.parentElement?.replaceWith(canvas);
    };
  }, [visible, failed, reduced, groups]);
  if (failed) return <p className="text-center text-sm">{groups.length} 個國家或地區</p>;
  return (
    <div className="mx-auto w-full max-w-80 text-center">
      <div className="relative aspect-square">
        <canvas
          ref={ref}
          className="aspect-square w-full cursor-grab touch-pan-y active:cursor-grabbing"
          role="slider"
          aria-label="旋轉地球"
          tabIndex={0}
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={188}
          onPointerDown={(e) => {
            if (!e.isPrimary) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              camera.current.phi += (e.key === "ArrowRight" ? 1 : -1) * 0.2;
              redraw.current();
            }
          }}
        />
        {groups
          .filter((g) => g.key !== "TW" && g.blocked > 0 && Object.hasOwn(points, g.key))
          .map(({ key }) => (
            <span
              key={key}
              ref={(node) => {
                if (node) crosses.current.set(key, node);
                else crosses.current.delete(key);
              }}
              hidden
              aria-hidden="true"
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-orange-600 p-0.5 text-white shadow-sm"
              style={{
                positionAnchor: "--cobe-arc-" + key,
                top: "anchor(center)",
                left: "anchor(center)",
                opacity: "var(--cobe-visible-arc-" + key + ", 0)",
              }}
            >
              <X size={12} strokeWidth={3} />
            </span>
          ))}
      </div>
    </div>
  );
}
