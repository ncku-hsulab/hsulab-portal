import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@ncku-hsulab/ui/button";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { Input } from "@ncku-hsulab/ui/input";
import { NavigationRow } from "@ncku-hsulab/ui/list";
import { Popover, PopoverContent, PopoverTrigger } from "@ncku-hsulab/ui/popover";
import { VirtualList } from "@ncku-hsulab/ui/virtual-list";
import type { NetworkSnapshot } from "./model";

type Node = NetworkSnapshot["nodes"][number];
const ownerOf = (node: Node) => (node.kind === "LAB" ? "實驗室" : node.owner);

/** One machine out of all of them, by name, owner or address. */
export function MachinePicker({
  selected,
  nodes,
  onPick,
}: {
  selected?: Node;
  nodes: Node[];
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // State, not a ref: the list measures it once it is there.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return nodes
      .filter(
        (n) => !q || [n.name, ownerOf(n), n.address].some((x) => x?.toLowerCase().includes(q)),
      )
      .sort((a, b) => a.name.localeCompare(b.name, "zh-TW", { numeric: true }));
  }, [nodes, query]);
  function choose(node: Node) {
    onPick(node.id);
    setOpen(false);
    setQuery("");
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className="-ml-2 h-12 w-[calc(100%+0.5rem)] justify-between gap-2 rounded-xl px-2 text-left text-[15px] font-normal"
          aria-label={"機器，" + (selected?.name ?? "選擇機器")}
        >
          <span className={cn("min-w-0 truncate", !selected && "text-muted-foreground/70")}>
            {selected?.name ?? "選擇機器"}
          </span>
          <ChevronsUpDown className="text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="機器"
        className="flex max-h-[min(25rem,var(--radix-popover-content-available-height))] w-[min(21rem,calc(100vw-2rem))] flex-col gap-1 p-2"
      >
        <Input
          type="search"
          value={query}
          aria-label="搜尋機器"
          placeholder="機器名稱、成員或 IP"
          className="shrink-0 rounded-xl border-0 bg-muted shadow-none"
          onChange={(e) => {
            setQuery(e.target.value);
            scroller?.scrollTo(0, 0);
          }}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && e.key === "Enter" && matches.length === 1)
              choose(matches[0]);
          }}
        />
        <div ref={setScroller} className="min-h-0 overflow-y-auto overscroll-contain">
          {!matches.length && (
            <p className="px-3 py-4 text-sm text-muted-foreground">找不到符合的機器</p>
          )}
          <VirtualList
            label="機器"
            getScrollElement={() => scroller}
            items={matches}
            getKey={(n) => n.id}
            estimateSize={60}
            renderItem={(n) => (
              <NavigationRow
                as="div"
                title={n.name}
                subtitle={[ownerOf(n), n.address, !n.online && "離線"].filter(Boolean).join(" · ")}
                chevron={false}
                trailing={selected?.id === n.id && <Check className="size-4" aria-label="已選擇" />}
                onClick={() => choose(n)}
              />
            )}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
