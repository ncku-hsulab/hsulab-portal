import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  FileWarning,
  ImageOff,
  Mail,
  MailOpen,
  Paperclip,
  Star,
  Trash2,
  Undo2,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useState, type ReactNode, type Ref } from "react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ncku-hsulab/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ncku-hsulab/ui/tooltip";
import { formatDate } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { paneBar } from "@ncku-hsulab/ui/split-panes";
import { formatBytes, trashExpiresAt, type MailMessage } from "@/features/mailbox/model";
import { MailHtmlFrame } from "./mail-html-frame";

export type ReaderAction =
  | "toggle-read"
  | "toggle-star"
  | "toggle-archive"
  | "trash"
  | "restore"
  | "purge";

function ActionButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className="rounded-full"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={4}>{label}</TooltipContent>
    </Tooltip>
  );
}

function Attachments({ message, live }: { message: MailMessage; live: boolean }) {
  if (message.attachments.length === 0) return null;
  return (
    <section aria-labelledby="mail-attachments" className="mt-8 border-t border-border pt-5">
      <h3 id="mail-attachments" className="mb-3 flex items-center gap-1.5 text-sm font-medium">
        <Paperclip className="size-4 text-muted-foreground" aria-hidden />
        附件 {message.attachments.length} 個
      </h3>
      <ul className="grid max-w-2xl gap-2">
        {message.attachments.map((file) => (
          <li
            key={file.id}
            className={cn(
              "flex items-center gap-3 rounded-xl border px-3 py-2.5",
              file.available ? "border-border bg-card" : "border-dashed border-warning/40",
            )}
          >
            <span
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-lg",
                file.available ? "bg-muted text-muted-foreground" : "bg-warning-soft text-warning",
              )}
              aria-hidden
            >
              {file.available ? (
                <Paperclip className="size-4" />
              ) : (
                <FileWarning className="size-4" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{file.filename}</span>
              <span className="block text-xs text-muted-foreground">
                {file.available ? formatBytes(file.sizeBytes) : "無法解析，原始信件已保留"}
              </span>
            </span>
            {file.available &&
              (live ? (
                <Button variant="outline" size="sm" asChild className="rounded-full">
                  <a
                    href={`/api/v1/mail/messages/${encodeURIComponent(message.id)}/attachments/${encodeURIComponent(file.id)}`}
                  >
                    下載
                  </a>
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled className="rounded-full">
                  下載
                </Button>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MessageReader({
  message,
  mailboxLabel,
  canManage,
  shared,
  headingRef,
  onAction,
  onBack,
  live = false,
  busy = false,
}: {
  message: MailMessage;
  mailboxLabel: string;
  canManage: boolean;
  shared: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  onAction: (action: ReaderAction) => void;
  /** Phones only: returns to the list. */
  onBack?: () => void;
  live?: boolean;
  busy?: boolean;
}) {
  const reduced = useReducedMotion();
  // Plain-text view is a per-message choice; opening another message shows its layout again.
  const [plainFor, setPlainFor] = useState<string | null>(null);
  const plain = plainFor === message.id;
  const setPlain = (on: boolean) => setPlainFor(on ? message.id : null);
  return (
    <m.article
      key={message.id}
      initial={reduced ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      aria-labelledby="mail-subject"
      aria-busy={busy}
      className="flex min-h-full flex-col bg-card"
    >
      <div
        data-scroll-inset=""
        className={cn(
          "sticky top-0 z-20 bg-card/95 backdrop-blur",
          // Desktop panes: the same bar as the sidebar's title and the list's search.
          onBack ? "flex items-center gap-1 border-b border-border px-2 py-1.5 sm:px-4" : paneBar,
        )}
      >
        {onBack && (
          <Button variant="ghost" className="mr-auto rounded-full" onClick={onBack}>
            <ArrowLeft />
            返回列表
          </Button>
        )}
        <fieldset disabled={busy} className={cn("flex items-center", !onBack && "ml-auto")}>
          {message.trashedAt === null ? (
            <>
              <ActionButton
                label={message.read ? "標為未讀" : "標為已讀"}
                onClick={() => onAction("toggle-read")}
              >
                {message.read ? <Mail /> : <MailOpen />}
              </ActionButton>
              <ActionButton
                label={message.starred ? "移除星號" : "加上星號"}
                pressed={message.starred}
                onClick={() => onAction("toggle-star")}
              >
                <Star className={cn(message.starred && "fill-warning text-warning")} />
              </ActionButton>
              <ActionButton
                label={message.archived ? "移回收件匣" : "封存"}
                onClick={() => onAction("toggle-archive")}
              >
                {message.archived ? <ArchiveRestore /> : <Archive />}
              </ActionButton>
              {canManage && (
                <ActionButton label="移到垃圾桶" onClick={() => onAction("trash")}>
                  <Trash2 />
                </ActionButton>
              )}
            </>
          ) : canManage ? (
            <>
              <ActionButton label="還原信件" onClick={() => onAction("restore")}>
                <Undo2 />
              </ActionButton>
              <AlertDialog>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="永久刪除"
                        className="rounded-full text-destructive"
                      >
                        <Trash2 />
                      </Button>
                    </AlertDialogTrigger>
                  </TooltipTrigger>
                  <TooltipContent>永久刪除</TooltipContent>
                </Tooltip>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>永久刪除這封信？</AlertDialogTitle>
                    <AlertDialogDescription>
                      「{message.subject}」連同附件從{mailboxLabel}刪除，無法還原
                      {shared ? "，共用信箱的所有成員都會看不到。" : "。"}
                      Gmail 副本與既有備份依各自的保存設定。
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={() => onAction("purge")}>
                      永久刪除
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : null}
        </fieldset>
      </div>

      <div className="px-4 py-5 sm:px-6 lg:px-10 lg:py-7">
        <h2
          id="mail-subject"
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-semibold tracking-tight text-pretty outline-none"
        >
          {message.subject}
        </h2>
        <div className="mt-4 flex flex-wrap items-start gap-x-3 gap-y-1">
          <InitialAvatar name={message.from.name} className="size-9 text-xs" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{message.from.name}</span>
              <span className="text-[13px] break-all text-muted-foreground">
                {message.from.address}
              </span>
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span>收件地址</span>
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-foreground/80">
                {message.recipient}
              </span>
              <span aria-hidden>·</span>
              <span>{mailboxLabel}</span>
            </p>
          </div>
          <time
            dateTime={message.receivedAt}
            className="shrink-0 text-xs text-muted-foreground tabular-nums max-sm:basis-full max-sm:pl-12"
          >
            {formatDate(message.receivedAt)}
          </time>
        </div>

        {message.remoteContentBlocked && (
          <Notice className="mt-5 text-[13px]">
            <span className="flex items-center gap-2">
              <ImageOff className="size-4 shrink-0" aria-hidden />
              已阻擋遠端圖片與追蹤內容。
            </span>
          </Notice>
        )}
        {message.trashedAt !== null ? (
          <Notice tone="warning" className="mt-5 text-[13px]">
            已移到垃圾桶，將於 {formatDate(trashExpiresAt(message.trashedAt))} 到期自動永久刪除。
            {shared && "此狀態對共用信箱所有成員生效，僅管理者可還原或永久刪除。"}
          </Notice>
        ) : shared && canManage ? (
          <Notice className="mt-5 text-[13px]">
            刪除這封共用信件會影響此信箱所有成員；移到垃圾桶後保留 30 天。
          </Notice>
        ) : null}

        {/* Server-sanitized HTML, only ever inside the sandboxed frame; otherwise plain text. */}
        {message.html && !plain ? (
          <div className="mt-6">
            <MailHtmlFrame html={message.html} title={`信件內容：${message.subject}`} />
          </div>
        ) : (
          <div
            data-selectable=""
            className="mt-6 max-w-3xl text-[15px] leading-7 whitespace-pre-wrap text-foreground/90"
          >
            {message.body}
          </div>
        )}
        {message.html && (
          <button
            type="button"
            onClick={() => setPlain(!plain)}
            className="mt-3 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {plain ? "顯示原本排版" : "改看純文字"}
          </button>
        )}

        {message.parseStatus === "raw_only" && (
          <Notice tone="warning" className="mt-5">
            正文無法解析，原始信件已保留。
          </Notice>
        )}
        <Attachments message={message} live={live} />
        {live && (
          <Button variant="ghost" size="sm" asChild className="mt-5 rounded-full">
            <a href={`/api/v1/mail/messages/${encodeURIComponent(message.id)}/raw`}>下載原始信件</a>
          </Button>
        )}
      </div>
    </m.article>
  );
}
