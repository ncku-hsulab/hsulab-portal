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
const names = new Intl.DisplayNames(["zh-TW"], { type: "region" });
const rad = Math.PI / 180;

export default function WafGlobe({ groups }: { groups: Group[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const arrival = useRef<HTMLSpanElement>(null);
  const caption = useRef<HTMLSpanElement>(null);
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
      routes: { arc: Arc; blocked: boolean; label: string }[] = [];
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
      const label = names.of(g.key) ?? g.key;
      if (g.blocked)
        routes.push({
          arc: { from: location, to: destination, color: orange },
          blocked: true,
          label,
        });
      if (g.total > g.blocked)
        routes.push({
          arc: { from: location, to: destination, color: blue },
          blocked: false,
          label,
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
      last = performance.now(),
      current = -1;
    const draw = () => {
      const now = performance.now();
      if (document.hidden) {
        last = now;
        return;
      }
      if (!reduced && !drag.current) time += Math.min(now - last, 100);
      last = now;
      const phase = (time % 2800) / 2800;
      const index = Math.floor(time / 2800) % Math.max(routes.length, 1);
      const route = routes[index];
      const { phi, theta } = camera.current;
      canvas.setAttribute("aria-valuenow", String(Math.round((((phi / rad) % 360) + 360) % 360)));
      if (index !== current && caption.current) {
        current = index;
        caption.current.textContent = route
          ? route.label + " → 台灣 · " + (route.blocked ? "攔截" : "觀察")
          : "台灣 · 入口";
      }
      const arcs: Arc[] = markers
        .slice(0, -1)
        .slice(0, 6)
        .map((m) => ({ from: m.location, to: destination, color: [0.52, 0.72, 0.77] }));
      if (route)
        arcs.push({
          ...route.arc,
          progress: reduced ? 1 : [Math.max(0, (phase - 0.58) * 2.4), Math.min(1, phase * 1.55)],
        });
      globe.update({ phi, theta, arcs });
      // Project the destination on the same square, unflattened COBE sphere as the arcs.
      const lat = destination[0] * rad,
        lon = destination[1] * rad + phi;
      const x = Math.cos(lat) * Math.cos(lon),
        y = Math.sin(lat),
        z = -Math.cos(lat) * Math.sin(lon);
      const front = Math.sin(theta) * y + Math.cos(theta) * z > 0;
      if (arrival.current) {
        arrival.current.hidden = !front || !route?.blocked || (!reduced && phase < 0.645);
        arrival.current.style.left = 50 + 40.4 * x + "%";
        arrival.current.style.top = 50 - 40.4 * (Math.cos(theta) * y - Math.sin(theta) * z) + "%";
      }
    };
    draw();
    const timer = reduced || !routes.length ? undefined : window.setInterval(draw, 50);
    const move = (event: PointerEvent) => {
      const start = drag.current;
      if (start?.id !== event.pointerId) return;
      camera.current.phi -= (event.clientX - start.x) * 0.009;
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
              camera.current.phi += (e.key === "ArrowRight" ? -1 : 1) * 0.2;
              redraw.current();
            }
          }}
        />
        <span
          ref={arrival}
          hidden
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-orange-600 p-1 text-white shadow-md"
        >
          <X size={14} strokeWidth={3} />
        </span>
      </div>
      <span ref={caption} className="text-xs font-medium" />
    </div>
  );
}
