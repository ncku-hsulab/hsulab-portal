import { Play } from "lucide-react";
import { useEffect } from "react";
import { Section } from "@/components/list";
import { buttonVariants } from "@/components/ui/button";
import { AppLink } from "@/lib/navigate";
import { TableOfContents } from "@/features/integration-docs/toc";
import { DETAILS, QUICK, type DocTopic } from "../model";
import type { DocsSource } from "../source";
import { isTourId, tourHref, tourTitle, type TourId } from "../tours";
import { DocBlocks, type EmbedRegistry } from "./doc-content";
import { DocLink } from "../doc-link";
import { audienceLabels } from "../config";

/**
 * One topic: 「快速理解」 first (a minute to read), then 「技術細節」 with its sections. A
 * section in the URL's hash scrolls into view and takes focus.
 */
export function TopicView({
  topic,
  section,
  source,
  embeds,
}: {
  topic: DocTopic;
  section?: string;
  source: DocsSource;
  embeds: EmbedRegistry;
}) {
  useEffect(() => {
    if (!section) return;
    const element = document.getElementById(section);
    element?.scrollIntoView({ block: "start" });
    element?.focus({ preventScroll: true });
  }, [topic.id, section]);

  const tours = topic.tours.filter(isTourId);
  const related = topic.related
    .map((id) => source.topic(id))
    .filter((entry): entry is DocTopic => Boolean(entry));
  const toc = topic.sections.filter((entry) =>
    topic.details.some((b) => b.kind === "heading" && b.id === entry.id),
  );

  return (
    <div className="xl:grid xl:grid-cols-[minmax(0,44rem)_12rem] xl:justify-between xl:gap-10">
      <article className="min-w-0 text-[15px] leading-relaxed text-pretty">
        <p className="text-[13px] text-muted-foreground">
          寫給{topic.audience.map((value) => audienceLabels[value]).join("、")}
          {topic.preview && " · 部分內容尚未推出"}
        </p>

        <section aria-labelledby={`${QUICK}-title`} className="mt-4">
          <h2
            id={QUICK}
            tabIndex={-1}
            className="scroll-mt-24 text-[13px] font-semibold tracking-wide text-primary outline-none"
          >
            <span id={`${QUICK}-title`}>快速理解</span>
          </h2>
          <div className="mt-2 space-y-3">
            <DocBlocks blocks={topic.quick} embeds={embeds} />
          </div>
          {tours.length > 0 && (
            <div className="mt-5 grid justify-items-start gap-2">
              {tours.length > 1 && <p className="text-[13px] text-muted-foreground">帶我做一次</p>}
              <div className="flex flex-wrap gap-2">
                {tours.map((id: TourId) => (
                  <AppLink
                    href={tourHref(id)}
                    key={id}
                    className={buttonVariants({
                      variant: tours.length > 1 ? "secondary" : "default",
                    })}
                  >
                    <Play className="size-4" aria-hidden />
                    {tours.length > 1 ? tourTitle(id) : "帶我做一次"}
                  </AppLink>
                ))}
              </div>
            </div>
          )}
        </section>

        <section aria-labelledby={`${DETAILS}-title`} className="mt-12">
          <h2
            id={DETAILS}
            tabIndex={-1}
            className="scroll-mt-24 border-t border-border pt-6 text-[13px] font-semibold tracking-wide text-muted-foreground outline-none"
          >
            <span id={`${DETAILS}-title`}>技術細節</span>
          </h2>
          {toc.length >= 3 && (
            <div className="xl:hidden">
              <TableOfContents items={toc} variant="inline" />
            </div>
          )}
          <div className="mt-2 space-y-3">
            <DocBlocks blocks={topic.details} embeds={embeds} />
          </div>
        </section>

        {related.length > 0 && (
          <div className="mt-12">
            <Section caption="相關說明">
              {related.map((entry) => (
                <DocLink key={entry.id} topic={entry.id} variant="row">
                  {entry.title}
                </DocLink>
              ))}
            </Section>
          </div>
        )}
      </article>
      {toc.length >= 3 && <TableOfContents items={toc} variant="aside" />}
    </div>
  );
}
