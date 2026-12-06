import { FlaskConical, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ncku-hsulab/ui/select";
import { MailboxPage, type MailboxScenario } from "./mailbox-page";
import { sampleMailboxes, sampleMessages, sampleCheckedAt } from "@/features/mailbox/sample-data";

const scenarios: { value: MailboxScenario; label: string }[] = [
  { value: "ready", label: "一般" },
  { value: "unavailable", label: "服務無法連線" },
  { value: "loading", label: "載入中" },
  { value: "error", label: "載入失敗" },
  { value: "empty", label: "沒有信件" },
];

/** Portal's mailbox page until real inbound mail and mailbox ACL are connected. */
export function MailboxPreviewPage() {
  const [scenario, setScenario] = useState<MailboxScenario>("ready");
  const [revision, setRevision] = useState(0);
  return (
    <MailboxPage
      key={revision}
      mailboxes={sampleMailboxes}
      initialMessages={sampleMessages}
      checkedAt={sampleCheckedAt}
      scenario={scenario}
      onRetry={() => setScenario("ready")}
      banner={
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/30 bg-warning-soft px-4 py-1.5 text-[13px] text-warning">
          <FlaskConical className="size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            <strong className="font-semibold">設計預覽・範例信件</strong>
            <span className="max-xl:hidden">
              。不連線 Cloudflare、NAS 或 API；讀取權限與雲端儲存尚未定案，操作只存在本頁。
            </span>
          </p>
          <Select value={scenario} onValueChange={(value) => setScenario(value as MailboxScenario)}>
            <SelectTrigger size="sm" aria-label="預覽狀態" className="bg-card text-foreground">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              {scenarios.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            size="sm"
            className="text-warning hover:bg-card/60"
            onClick={() => {
              setScenario("ready");
              setRevision((value) => value + 1);
            }}
          >
            <RotateCcw />
            重設
          </Button>
        </div>
      }
    />
  );
}
