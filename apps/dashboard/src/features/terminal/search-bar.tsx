import { ChevronDown, ChevronUp, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import { NavIconButton } from "@ncku-hsulab/ui/nav-actions";
import { searchOptions } from "./use-xterm";

/**
 * Find in the scrollback: one fixed row under the bar. Enter finds the next match, Shift+Enter
 * the previous one, Esc closes and returns to the terminal.
 */
export function SearchBar({ search, onClose }: { search: SearchAddon; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [result, setResult] = useState<{ index: number; count: number } | null>(null);

  useEffect(() => {
    input.current?.focus();
    const subscription = search.onDidChangeResults(({ resultIndex, resultCount }) =>
      setResult({ index: resultIndex, count: resultCount }),
    );
    return () => {
      subscription.dispose();
      search.clearDecorations();
    };
  }, [search]);

  const find = (direction: "next" | "previous", incremental = false) => {
    if (!term) return;
    if (direction === "next") search.findNext(term, { ...searchOptions(), incremental });
    else search.findPrevious(term, searchOptions());
  };

  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border/70 bg-background px-2">
      <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-muted px-2.5">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          ref={input}
          type="search"
          enterKeyHint="search"
          data-terminal-search
          aria-label="搜尋終端機內容"
          placeholder="搜尋"
          value={term}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            const next = event.target.value;
            setTerm(next);
            if (!next) {
              search.clearDecorations();
              setResult(null);
            } else search.findNext(next, { ...searchOptions(), incremental: true });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              find(event.shiftKey ? "previous" : "next");
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-label-tertiary sm:text-[15px]"
        />
        {term && result && (
          <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
            {result.count === 0 ? "沒有結果" : `${result.index + 1}/${result.count}`}
          </span>
        )}
      </label>
      <NavIconButton
        icon={ChevronUp}
        label="上一個"
        disabled={!term}
        onClick={() => find("previous")}
      />
      <NavIconButton
        icon={ChevronDown}
        label="下一個"
        disabled={!term}
        onClick={() => find("next")}
      />
      <button
        type="button"
        onClick={onClose}
        className="h-11 shrink-0 rounded-full px-3 text-[16px] font-semibold text-link focus-inset active:opacity-60"
      >
        完成
      </button>
    </div>
  );
}
