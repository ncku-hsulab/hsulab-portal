import { useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@ncku-hsulab/ui/button";
import { Input } from "@ncku-hsulab/ui/input";
import { NavigationRow } from "@ncku-hsulab/ui/list";
import { Popover, PopoverContent, PopoverTrigger } from "@ncku-hsulab/ui/popover";
import { VirtualList } from "@ncku-hsulab/ui/virtual-list";
import { groupLabel, type MapNode } from "./map-model";

export function EndpointPicker({
  label,
  selected,
  nodes,
  onPick,
}: {
  label: string;
  selected?: MapNode;
  nodes: MapNode[];
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? nodes.filter((n) =>
          [n.name, n.owner, groupLabel(n), n.address].some((x) => x?.toLowerCase().includes(q)),
        )
      : nodes;
  }, [nodes, query]);
  function choose(node: MapNode) {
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
          className="h-auto min-h-11 min-w-0 justify-between gap-2 rounded-xl bg-card px-3 py-2 text-left"
          aria-label={label + "，" + (selected?.name ?? "選擇機器")}
        >
          <span className="min-w-0">
            <span className="block text-xs font-normal text-muted-foreground">{label}</span>
            <span className="block truncate">{selected?.name ?? "選擇機器"}</span>
          </span>
          <ChevronsUpDown className="text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        className="flex max-h-[min(25rem,var(--radix-popover-content-available-height))] w-[min(21rem,calc(100vw-2rem))] flex-col gap-1 p-2"
      >
        <Input
          type="search"
          value={query}
          aria-label={"搜尋" + label}
          placeholder="機器名稱、成員或 IP"
          className="shrink-0 rounded-xl border-0 bg-muted shadow-none"
          onChange={(e) => {
            setQuery(e.target.value);
            if (scroller.current) scroller.current.scrollTop = 0;
          }}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && e.key === "Enter" && matches.length === 1)
              choose(matches[0]);
          }}
        />
        <div ref={scroller} className="min-h-0 overflow-y-auto overscroll-contain">
          {!matches.length && (
            <p className="px-3 py-4 text-sm text-muted-foreground">找不到符合的機器</p>
          )}
          <VirtualList
            label={label}
            getScrollElement={() => scroller.current}
            items={matches}
            getKey={(n) => n.id}
            estimateSize={60}
            renderItem={(n) => (
              <NavigationRow
                as="div"
                title={n.name}
                subtitle={[groupLabel(n), n.address, !n.online && "離線"]
                  .filter(Boolean)
                  .join(" · ")}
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
