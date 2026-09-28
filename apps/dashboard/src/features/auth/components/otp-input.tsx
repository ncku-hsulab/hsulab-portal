import { motion, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * An 8-digit code shown as boxes. One real input underneath keeps paste, one-time-code
 * autofill, the numeric keyboard and screen readers working as for a normal field.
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
  return (
    <div className="relative">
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
        className="absolute inset-0 z-10 w-full cursor-text opacity-0"
      />
      <div aria-hidden className="flex gap-1.5 sm:gap-2">
        {Array.from({ length }, (_, index) => {
          const digit = value[index];
          const current = focused && index === active;
          return (
            <span
              key={index}
              className={cn(
                "grid h-13 min-w-0 flex-1 place-items-center rounded-xl border bg-card font-mono text-xl font-semibold tabular-nums transition-[border-color,box-shadow,transform] duration-150 sm:h-14",
                digit ? "border-foreground/25" : "border-input",
                current && "border-ring ring-3 ring-ring/20",
                invalid && "border-destructive/50",
                index === 3 && "mr-1 sm:mr-2",
              )}
            >
              {digit ? (
                // Keyed by position and digit, so each new digit pops in once.
                <motion.span
                  key={`${index}-${digit}`}
                  initial={reduced ? false : { scale: 0.4, opacity: 0, y: 6 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  transition={{ type: "spring", stiffness: 600, damping: 22 }}
                >
                  {digit}
                </motion.span>
              ) : current ? (
                <span className="h-6 w-px animate-pulse bg-foreground" />
              ) : (
                ""
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}
