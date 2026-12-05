import { useEffect, useState } from "react";

/**
 * The sign-in page's background: three large, very soft moss and lime washes that drift on
 * slow loops (transform only, no blur filter, so typing never waits on paint). They pause
 * while the tab is hidden and stay still under reduced motion. `still`: the same washes without
 * motion, for ceremony screens, where only the focal object moves (2026-12-06).
 */
export function LoginBackdrop({ still = false }: { still?: boolean }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return (
    <div
      aria-hidden
      data-paused={hidden || still || undefined}
      className="login-backdrop pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      <span className="login-wash [--wash:rgb(75_122_92/0.16)] top-[-30vmax] left-[-20vmax] animate-[login-drift-a_34s_ease-in-out_infinite_alternate]" />
      <span className="login-wash [--wash:rgb(205_240_79/0.2)] right-[-25vmax] bottom-[-35vmax] animate-[login-drift-b_40s_ease-in-out_infinite_alternate]" />
      <span className="login-wash [--wash:rgb(33_60_46/0.07)] top-[20vh] right-[-30vmax] animate-[login-drift-c_28s_ease-in-out_infinite_alternate]" />
    </div>
  );
}
