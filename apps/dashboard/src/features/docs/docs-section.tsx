import { BookOpen, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Section, NavigationRow } from "@/components/list";
import { ListToolbar } from "@/components/list-toolbar";
import { EmptyState, PageHeader } from "@/components/page-layout";
import { ViewTransition } from "@/components/view-transition";
import { useMediaQuery } from "@/hooks/use-media-query";
import { usePathname } from "@/hooks/use-pathname";
import { AppLink } from "@/lib/navigate";
import { DOCS_BASE, DOCS_TITLE } from "./config";
import { docs, docsIndex } from "./docs";
import { embeds } from "./diagrams/embeds";
import { docPath, readDocPath } from "./links";
import type { DocTopic } from "./model";
import type { DocHit } from "./search";
import type { TourLauncher } from "./tours";
import { TopicView } from "./ui/topic-view";

/** Split view from here up (iPadOS Settings); drill-in below. */
const SPLIT_QUERY = "(min-width: 768px)";

/**
 * 說明 (`/docs`, `/docs/<topic>#<section>`): the topic list beside the topic on tablets and
 * desktops, a drill-in list on phones. It reads topics only through `docs` and `docsIndex`.
 */
export function DocsSection({ tours }: { tours: TourLauncher }) {
  const pathname = usePathname();
  const target = readDocPath(pathname, typeof window === "undefined" ? "" : window.location.hash);
  const topic = target ? docs.topic(target.topic) : undefined;
  const split = useMediaQuery(SPLIT_QUERY);
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim());
  const hits = deferred ? docsIndex.search(deferred) : null;
  const search = { value: query, onChange: setQuery, placeholder: "搜尋說明" };

  const content =
    target && !topic ? (
      <EmptyState title="找不到這篇說明" info="可能已改名或移除。" />
    ) : topic ? (
      <TopicView
        topic={topic}
        section={target?.section}
        source={docs}
        embeds={embeds}
        tours={tours}
      />
    ) : null;

  if (!split)
    return (
      <ViewTransition viewKey={topic ? `doc/${topic.id}` : "docs"} depth={topic ? 1 : 0}>
        {target ? (
          <>
            <PageHeader
              title={topic?.title ?? DOCS_TITLE}
              phoneTitle="bar"
              breadcrumbs={[
                { label: DOCS_TITLE, href: DOCS_BASE },
                { label: topic?.title ?? "", href: pathname },
              ]}
            />
            {content}
          </>
        ) : (
          <>
            <PageHeader title={DOCS_TITLE} phoneTitle="large" />
            <ListToolbar search={search} />
            {hits ? <Hits hits={hits} /> : <Catalog />}
          </>
        )}
      </ViewTransition>
    );

  return (
    <div className="grid grid-cols-[13rem_minmax(0,1fr)] items-start gap-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <nav
        aria-label="說明主題"
        className="sticky top-[calc(var(--sticky-top)+1rem)] max-h-[calc(100dvh-var(--sticky-top)-2rem)] overflow-y-auto overscroll-contain pb-6"
      >
        <label className="relative mb-4 block">
          <span className="sr-only">搜尋說明</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜尋說明"
            className="h-10 w-full rounded-xl bg-muted pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>
        {hits ? <SideHits hits={hits} /> : <SideList current={topic?.id} />}
      </nav>
      <div className="min-w-0" data-bleed-start="">
        <PageHeader
          title={topic?.title ?? DOCS_TITLE}
          phoneTitle={topic ? "bar" : "large"}
          breadcrumbs={
            topic
              ? [
                  { label: DOCS_TITLE, href: DOCS_BASE },
                  { label: topic.title, href: docPath({ topic: topic.id }) },
                ]
              : undefined
          }
        />
        {content ?? <Catalog />}
      </div>
    </div>
  );
}

/** Every category with its topics (phones' root; the desktop's landing page). */
function Catalog() {
  return docs.categories().map((category) => {
    const topics = docs.topics().filter((topic) => topic.category === category.id);
    return (
      <Section key={category.id} caption={category.title} info={category.summary}>
        {topics.map((topic) => (
          <TopicRow key={topic.id} topic={topic} />
        ))}
      </Section>
    );
  });
}

function TopicRow({ topic }: { topic: DocTopic }) {
  return (
    <NavigationRow
      href={docPath({ topic: topic.id })}
      icon={BookOpen}
      title={topic.title}
      subtitle={topic.summary}
    />
  );
}

function Hits({ hits }: { hits: DocHit[] }) {
  if (hits.length === 0) return <EmptyState title="沒有符合的說明" />;
  return (
    <Section caption={`${hits.length} 個結果`}>
      {hits.map((hit) => (
        <NavigationRow
          key={`${hit.topic}#${hit.section ?? ""}`}
          href={docPath(hit)}
          icon={BookOpen}
          title={hit.context ? `${hit.context} › ${hit.title}` : hit.title}
          subtitle={hit.snippet}
        />
      ))}
    </Section>
  );
}

const sideLink =
  "flex min-h-9 items-center rounded-xl px-3 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted focus-visible:outline-none aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-accent-foreground";

function SideList({ current }: { current?: string }) {
  return (
    <div className="grid gap-4">
      {docs.categories().map((category) => (
        <section key={category.id} aria-labelledby={`docs-${category.id}`}>
          <h2 id={`docs-${category.id}`} className="px-3 pb-1 text-[12px] text-muted-foreground">
            {category.title}
          </h2>
          <ul className="grid gap-0.5">
            {docs
              .topics()
              .filter((topic) => topic.category === category.id)
              .map((topic) => (
                <li key={topic.id}>
                  <AppLink
                    href={docPath({ topic: topic.id })}
                    aria-current={topic.id === current ? "page" : undefined}
                    className={sideLink}
                  >
                    {topic.title}
                  </AppLink>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function SideHits({ hits }: { hits: DocHit[] }) {
  if (hits.length === 0)
    return <p className="px-3 text-sm text-muted-foreground">沒有符合的說明</p>;
  return (
    <ul className="grid gap-0.5" aria-label={`${hits.length} 個結果`}>
      {hits.map((hit) => (
        <li key={`${hit.topic}#${hit.section ?? ""}`}>
          <AppLink href={docPath(hit)} className={`${sideLink} flex-col items-start py-1.5`}>
            <span className="text-foreground">{hit.title}</span>
            {hit.context && <span className="text-[12px]">{hit.context}</span>}
          </AppLink>
        </li>
      ))}
    </ul>
  );
}
