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
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode, Ref } from "react";
import { InitialAvatar } from "@/components/initial-avatar";
import { Notice } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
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
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { formatBytes, trashExpiresAt, type PreviewMessage } from "@/features/mailbox/model";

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

function Attachments({ message }: { message: PreviewMessage }) {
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
            {file.available && (
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* aria-disabled keeps it focusable so the reason stays reachable by keyboard. */}
                  <Button
                    variant="outline"
                    size="sm"
                    aria-disabled
                    className="rounded-full opacity-60"
                    onClick={(event) => event.preventDefault()}
                  >
                    下載
                  </Button>
                </TooltipTrigger>
                <TooltipContent sideOffset={4}>
                  預覽不提供下載；正式版經權限檢查後提供
                </TooltipContent>
              </Tooltip>
            )}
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
}: {
  message: PreviewMessage;
  mailboxLabel: string;
  canManage: boolean;
  shared: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  onAction: (action: ReaderAction) => void;
  /** Phones only: returns to the list. */
  onBack?: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.article
      key={message.id}
      initial={reduced ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      aria-labelledby="mail-subject"
      className="flex min-h-full flex-col"
    >
      <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-border bg-card/95 px-2 py-1.5 backdrop-blur sm:px-4">
        {onBack && (
          <Button variant="ghost" className="mr-auto rounded-full" onClick={onBack}>
            <ArrowLeft />
            返回列表
          </Button>
        )}
        <div className={cn("flex items-center", !onBack && "ml-auto")}>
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
                      「{message.subject}」將從{mailboxLabel}永久刪除，無法還原。
                      {shared && "這會影響此共用信箱的所有成員。"}
                      目前只刪除範例資料；正式功能也會清除不再被引用的正文、附件與原始信。
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={() => onAction("purge")}>
                      確認永久刪除
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : null}
        </div>
      </div>

      <div className="px-4 py-5 sm:px-6 lg:px-8">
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
              已阻擋遠端圖片與追蹤內容，只顯示清理後的文字。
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

        {/* Plain text only: never render unsanitized message HTML here. */}
        <div className="mt-6 max-w-2xl text-[15px] leading-7 whitespace-pre-wrap text-foreground/90">
          {message.body}
        </div>

        <Attachments message={message} />
      </div>
    </motion.article>
  );
}
