import { motion, useReducedMotion } from "motion/react";
import { useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * A numeric code (8 digits by default) shown as boxes. One real input underneath keeps paste,
 * one-time-code autofill (iOS, password managers), the numeric keyboard and screen readers
 * working as for a normal field.
 *
 * The boxes size to the container, not the viewport: a CSS grid of `minmax(0, 1fr)` columns
 * capped at 3.5rem each, with the gap and digit size following the container width
 * (container query units). An even code is split in two halves by a wider gap, and stays on
 * one line down to a 320px phone inside a bottom sheet.
 */
export function OtpInput({
  id,
  value,
  onChange,
  length = 8,
  disabled,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const reduced = useReducedMotion();
  const active = Math.min(value.length, length - 1);
  const half = length % 2 === 0 ? length / 2 : null;
  const columns = half
    ? `repeat(${half}, minmax(0, 1fr)) var(--otp-split) repeat(${half}, minmax(0, 1fr))`
    : `repeat(${length}, minmax(0, 1fr))`;
  // Each box at most 3.5rem; the split counts as one more gap.
  const maxWidth = `calc(${length} * 3.5rem + ${length + (half ? 1 : -1)} * 0.5rem)`;
  return (
    <div className="@container w-full min-w-0">
      <div className="relative" style={{ maxWidth }}>
        <input
          ref={input}
          id={id}
          required
          inputMode="numeric"
          pattern={`[0-9]{${length}}`}
          minLength={length}
          maxLength={length}
          autoComplete="one-time-code"
          value={value}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, length))}
          // 16px keeps iOS from zooming in on focus; the field itself stays invisible.
          className="absolute inset-0 z-10 w-full min-w-0 cursor-text text-base caret-transparent opacity-0"
        />
        <div
          aria-hidden
          className="grid gap-[clamp(0.1875rem,1.6cqi,0.5rem)] [--otp-split:clamp(0.125rem,1.4cqi,0.5rem)]"
          style={{ gridTemplateColumns: columns } as CSSProperties}
        >
          {Array.from({ length }, (_, index) => {
            const digit = value[index];
            const current = focused && index === active;
            const box = (
              <span
                key={index}
                className={cn(
                  "grid h-[clamp(2.625rem,13cqi,3.5rem)] min-w-0 place-items-center rounded-[clamp(0.5rem,2.4cqi,0.75rem)] border bg-card font-mono text-[clamp(1rem,5.2cqi,1.25rem)] font-semibold tabular-nums transition-[border-color,box-shadow] duration-150",
                  digit ? "border-foreground/25" : "border-input",
                  current && "border-ring ring-2 ring-ring/25",
                  invalid && "border-destructive/50",
                )}
              >
                {digit ? (
                  // Keyed by position and digit, so each new digit fades in once.
                  <motion.span
                    key={`${index}-${digit}`}
                    initial={reduced ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.15 }}
                  >
                    {digit}
                  </motion.span>
                ) : current ? (
                  <span className="h-[45%] w-px animate-pulse bg-foreground motion-reduce:animate-none" />
                ) : (
                  ""
                )}
              </span>
            );
            // An empty grid cell between the halves acts as the wider gap.
            return half && index === half ? [<span key="split" />, box] : box;
          })}
        </div>
      </div>
    </div>
  );
}
