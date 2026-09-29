import { Copy, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Freshly issued recovery codes: shown once, to copy or download before leaving. */
export function RecoveryCodes({ codes }: { codes: string[] }) {
  const text = codes.join("\n");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已複製復原碼。");
    } catch {
      toast.error("無法複製，請改用下載或手動抄寫。");
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([`HsuLab 復原碼（每組只能用一次）\n\n${text}\n`], { type: "text/plain" }),
    );
    const link = Object.assign(document.createElement("a"), {
      href: url,
      download: "hsulab-recovery-codes.txt",
    });
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <ol className="grid grid-cols-2 gap-x-6 gap-y-2.5 font-mono text-[15px] tracking-wide tabular-nums">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ol>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <Button variant="outline" className="rounded-full" onClick={() => void copy()}>
          <Copy />
          複製
        </Button>
        <Button variant="outline" className="rounded-full" onClick={download}>
          <Download />
          下載
        </Button>
      </div>
    </div>
  );
}
