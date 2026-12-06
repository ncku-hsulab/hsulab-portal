import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@ncku-hsulab/ui/lib/utils";

/** A round copy button; a check confirms for a moment. */
export function CopyButton({
  value,
  label,
  disabled,
  className,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? `已複製${label}` : `複製${label}`}
      disabled={disabled}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          toast.error("無法存取剪貼簿，請手動複製。");
        }
      }}
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-40",
        copied ? "text-success" : "text-muted-foreground",
        className,
      )}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
    </button>
  );
}
