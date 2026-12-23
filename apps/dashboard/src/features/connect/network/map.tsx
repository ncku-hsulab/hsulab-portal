import { useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { ArrowLeftRight, ArrowLeft, ArrowRight, Plus, X } from "lucide-react";
import { Button } from "@ncku-hsulab/ui/button";
import { Footnote, sectionSurface } from "@ncku-hsulab/ui/list";
import { Bleed } from "@ncku-hsulab/ui/bleed";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { MapDrawing } from "./map-drawing";
import { EndpointPicker } from "./map-picker";
import { MapInspector, MapSummary, PairPreview } from "./map-inspector";
import {
  entrance,
  orderedNodes,
  pageNodes,
  visibleConnections,
  pageSize,
  pairKey,
  type MapNode,
  type MapLink,
  type MapTraffic,
  type Pair,
} from "./map-model";

export type { MapNode, MapLink, MapTraffic } from "./map-model";

type NetworkMapProps = {
  nodes: MapNode[];
  links: MapLink[];
  traffic: MapTraffic[];
  onMachine?: (id: string) => void;
  /** For dense networks, derive grants only for the selected machine. */
  linksFor?: (id: string) => MapLink[];
  /** Asks for access where there is no way through; undefined where there is nothing to ask. */
  requestFor?: (from: MapNode, to: MapNode) => (() => void) | undefined;
  /** 加入機器, for a network with nothing in it. */
  onAdd?: () => void;
};

export function NetworkMap({
  nodes,
  links,
  traffic,
  linksFor,
  onMachine,
  requestFor,
  onAdd,
}: NetworkMapProps) {
  const inspector = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [selection, setSelection] = useState<Partial<Pair>>({});
  const [hover, setHover] = useState<Pair>();
  const [pageIndex, setPage] = useState(0);
  const sorted = useMemo(() => orderedNodes(nodes), [nodes]);
  const byId = useMemo(() => new Map(sorted.map((n) => [n.id, n])), [sorted]);
  const pages = Math.ceil(nodes.length / pageSize);
  const page = Math.max(0, Math.min(pageIndex, pages - 1));
  const from =
    byId.get(selection.from ?? "") ??
    (linksFor ? sorted.find((n) => !entrance(n) && n.id !== selection.to) : undefined);
  const to = byId.get(selection.to ?? "");
  const grants = useMemo(
    () => (linksFor && from ? linksFor(from.id) : links),
    [linksFor, from, links],
  );
  const visible = useMemo(
    () =>
      pageNodes(
        sorted,
        page,
        [from, to].filter((n): n is MapNode => !!n),
      ),
    [sorted, page, from, to],
  );
  const connections = useMemo(
    () => visibleConnections(visible, grants, traffic, linksFor ? from?.id : undefined),
    [visible, grants, traffic, linksFor, from],
  );

  if (!nodes.length)
    return (
      <EmptyState
        title="還沒有機器"
        action={
          onAdd && (
            <Button className="rounded-full" onClick={onAdd}>
              <Plus aria-hidden />
              加入機器
            </Button>
          )
        }
      />
    );

  function choose({ from, to }: Partial<Pair>) {
    setHover(undefined);
    setSelection({ from, to });
    if (from && to)
      requestAnimationFrame(() => {
        const pane = inspector.current;
        if (!pane || getComputedStyle(pane).position === "sticky") return;
        if (pane.getBoundingClientRect().top > window.innerHeight - 160)
          pane.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "nearest" });
      });
  }
  function selectNode(id: string) {
    if (from?.id === id) choose({ from: id });
    else if (to?.id === id && from) choose({ from: id, to: from.id });
    else if (from && !to) choose({ from: from.id, to: id });
    else if (!from && to && to.id !== id) choose({ from: id, to: to.id });
    else choose({ from: id });
  }

  const preview = hover && connections.has(pairKey(hover.from, hover.to)) ? hover : undefined;
  const origin = preview ? byId.get(preview.from) : from;
  const target = preview ? byId.get(preview.to) : to;
  const current = origin && target ? connections.get(pairKey(origin.id, target.id)) : undefined;
  const focused = origin ?? target;

  return (
    <div className="@container">
      <div
        data-scroll-inset=""
        className="sticky top-[calc(var(--sticky-top)+var(--section-tabs-height,0px))] isolate z-10 mb-2 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 py-2 @lg:gap-2"
      >
        <Bleed />
        <EndpointPicker
          label="來源"
          selected={from}
          nodes={sorted}
          onPick={(id) => choose({ from: id, to: id === to?.id ? from?.id : to?.id })}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="交換來源和目的地"
          disabled={!from || !to}
          onClick={() => choose({ from: to?.id, to: from?.id })}
        >
          <ArrowLeftRight aria-hidden />
        </Button>
        <EndpointPicker
          label="目的地"
          selected={to}
          nodes={sorted}
          onPick={(id) => choose({ to: id, from: id === from?.id ? to?.id : from?.id })}
        />
        {preview && current && origin && target && (
          <PairPreview from={origin} to={target} pair={current} />
        )}
      </div>
      <div className="grid items-start gap-4 @min-[48rem]:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0">
          <div className={cn(sectionSurface, "relative")}>
            <MapDrawing
              nodes={visible}
              connections={connections}
              from={origin?.id}
              to={target?.id}
              pinned={from && to ? pairKey(from.id, to.id) : undefined}
              onNode={selectNode}
              onPair={choose}
              onPreview={setHover}
            />
            <div className="flex min-h-12 flex-wrap items-center gap-x-3 px-3 pb-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-5 border-t border-current opacity-60" />
                可連線
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-5 border-t-[3px] border-dotted border-primary" />
                有流量
              </span>
              <div className="ml-auto flex items-center">
                {pages > 1 && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="上一批機器"
                      disabled={page === 0}
                      onClick={() => setPage(page - 1)}
                    >
                      <ArrowLeft aria-hidden />
                    </Button>
                    <span className="tabular-nums">
                      {page + 1} / {pages}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="下一批機器"
                      disabled={page >= pages - 1}
                      onClick={() => setPage(page + 1)}
                    >
                      <ArrowRight aria-hidden />
                    </Button>
                  </>
                )}
                {(selection.from || selection.to) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="清除選擇"
                    onClick={() => choose({})}
                  >
                    <X aria-hidden />
                  </Button>
                )}
              </div>
            </div>
          </div>
          {linksFor && <Footnote>顯示來源機器在這一頁的連線。</Footnote>}
        </div>
        <div
          ref={inspector}
          className="min-w-0 @min-[48rem]:sticky @min-[48rem]:top-[calc(var(--sticky-top)+var(--section-tabs-height,0px)+5rem)]"
        >
          {focused ? (
            <MapInspector
              from={focused}
              to={origin ? target : undefined}
              connection={current}
              onMachine={onMachine}
              requestFor={requestFor}
            />
          ) : (
            <MapSummary nodes={nodes} />
          )}
        </div>
      </div>
    </div>
  );
}
