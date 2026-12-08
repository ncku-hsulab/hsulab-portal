import { useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@ncku-hsulab/ui/alert-dialog";
import { pasteLines } from "./paste";

/** The question before a paste with line breaks: how many lines, and the text itself. */
export function PasteConfirm({
  text,
  onPaste,
  onCancel,
}: {
  text: string | null;
  onPaste: (text: string) => void;
  onCancel: () => void;
}) {
  const lines = text ? pasteLines(text) : [];
  return (
    <AlertDialog open={text !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {lines.length > 1 ? `貼上 ${lines.length} 行？` : "貼上並換行？"}
          </AlertDialogTitle>
          <AlertDialogDescription>每一行都可能直接當成指令執行。</AlertDialogDescription>
        </AlertDialogHeader>
        <pre className="max-h-40 overflow-auto rounded-[10px] bg-muted px-3 py-2 font-mono text-[12.5px] leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {lines.join("\n")}
        </pre>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction onClick={() => text && onPaste(text)}>貼上</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * When the clipboard cannot be read (the browser refused, or has no clipboard API): a field to
 * paste into by hand. What is pasted there is shown, so 貼上 is the confirmation.
 */
export function PasteField({
  open,
  onPaste,
  onCancel,
}: {
  open: boolean;
  onPaste: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setText("");
        onCancel();
      }}
    >
      <AlertDialogContent
        onOpenAutoFocus={(event) => {
          // The field, not 取消: one long-press there pastes.
          event.preventDefault();
          field.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>貼上</AlertDialogTitle>
          <AlertDialogDescription>長按下方欄位，選「貼上」。</AlertDialogDescription>
        </AlertDialogHeader>
        <textarea
          ref={field}
          aria-label="要貼上的內容"
          value={text}
          rows={4}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => setText(event.target.value)}
          className="w-full resize-none rounded-[10px] bg-muted px-3 py-2 font-mono text-[16px] outline-none sm:text-[13px]"
        />
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            disabled={!text}
            onClick={() => {
              onPaste(text);
              setText("");
            }}
          >
            貼上
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
