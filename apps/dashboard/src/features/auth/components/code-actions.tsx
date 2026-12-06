import { useEffect, useState, type ReactNode } from "react";
import { secondsLeft } from "../lib/sign-in-flow";

/** Seconds until `until`, ticking once a second while it is in the future. */
export function useCountdown(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  // A new deadline counts from now at once (state adjusted during render, not in an effect).
  const [counting, setCounting] = useState(until);
  if (counting !== until) {
    setCounting(until);
    setNow(Date.now());
  }
  useEffect(() => {
    if (until <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= until) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return secondsLeft(until, now);
}

/**
 * The quiet actions under a code field, the same for members and external people: change the
 * address on the left, 重新寄送 on the right with its cooldown.
 */
export function CodeActions({
  resendAt,
  busy,
  onResend,
  onChange,
  labels,
}: {
  /** When the server lets another code go out. */
  resendAt: number;
  busy: boolean;
  onResend: () => void;
  onChange: () => void;
  labels: { change: string; resend: string; resendIn: (seconds: number) => string };
}) {
  const wait = useCountdown(resendAt);
  return (
    <div className="mt-6 flex items-center justify-between gap-4">
      <CodeTextAction onClick={onChange} disabled={busy}>
        {labels.change}
      </CodeTextAction>
      <CodeTextAction onClick={onResend} disabled={busy || wait > 0}>
        {/* tabular digits, so the countdown never shifts the line */}
        <span className="tabular-nums">{wait > 0 ? labels.resendIn(wait) : labels.resend}</span>
      </CodeTextAction>
    </div>
  );
}

function CodeTextAction({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="-mx-2 min-h-11 rounded-lg px-2 text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:text-muted-foreground/70 disabled:hover:no-underline"
    >
      {children}
    </button>
  );
}
