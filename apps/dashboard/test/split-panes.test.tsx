import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PageHeader } from "../src/components/page-layout";
import { Pane, PaneEmpty, SplitPanes, paneBar } from "../src/components/split-panes";

test("every pane starts with the same bar, on one scheme of surfaces", () => {
  const html = renderToStaticMarkup(
    <SplitPanes columns="grid-cols-3">
      <Pane tone="sidebar" aria-label="信箱" bar={<span>title</span>}>
        side
      </Pane>
      <Pane aria-label="信件" bar={<span>search</span>} subBar={<span>more</span>}>
        list
      </Pane>
      <Pane aria-label="閱讀">reader</Pane>
    </SplitPanes>,
  );
  // Two bars in the list pane, one in the sidebar, none drawn by Pane for the reader.
  expect(html.split(`class="${paneBar}"`).length - 1).toBe(3);
  expect(html).toContain("bg-background");
  expect(html.match(/bg-card/g)?.length).toBe(2);
  expect(html).not.toContain("<h1");
});

test("PageHeader in a pane: a small title with its ⓘ, no breadcrumbs or large title", () => {
  const html = renderToStaticMarkup(
    <PageHeader
      layout="pane"
      title="收件匣"
      info="3 封未讀"
      breadcrumbs={[
        { label: "我的工作區", href: "/" },
        { label: "收件匣", href: "/mailbox" },
      ]}
    />,
  );
  expect(html).toContain("<h1>收件匣</h1>");
  expect(html).toContain("text-[17px]");
  expect(html).not.toContain("我的工作區");
});

test("an empty pane is an icon, one line and a caption", () => {
  const html = renderToStaticMarkup(
    <PaneEmpty icon={<svg />} title="沒有選擇信件" caption="↑↓ 或 j／k 切換信件" />,
  );
  expect(html).toContain("沒有選擇信件");
  expect(html).toContain("text-[12px]");
});
