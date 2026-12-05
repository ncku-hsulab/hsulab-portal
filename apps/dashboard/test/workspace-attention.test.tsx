import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Callout, CalloutStack } from "../src/components/callout";
import { workspaceAttention } from "../src/features/overview/model";

const none = { pendingRequests: 0, tokens: [] } as const;
const ids = (input: Parameters<typeof workspaceAttention>[0]) =>
  workspaceAttention(input).map((item) => `${item.id}:${item.title}`);

test("setup is not an attention item: nothing waits, nothing shows", () => {
  expect(ids(none)).toEqual([]);
});

test("every item says why in one line", () => {
  const items = workspaceAttention(
    {
      pendingRequests: 2,
      tokens: [
        {
          id: "t",
          name: "ci",
          revokedAt: null,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        } as never,
      ],
    },
    Date.now(),
  );
  expect(items.map((item) => item.id)).toEqual(["connect-requests", "tokens"]);
  for (const item of items) expect(item.detail?.length).toBeGreaterThan(0);
});

test("the stack shows two cards and 還有 N 項; the ✕ is apart from the card's link", () => {
  const card = (n: number) => (
    <Callout
      key={n}
      icon={<span />}
      title={`事項 ${n}`}
      detail="原因"
      onOpen={() => {}}
      dismissLabel={`略過：事項 ${n}`}
      onDismiss={() => {}}
    />
  );
  const html = renderToStaticMarkup(
    <CalloutStack label="待處理">{[1, 2, 3, 4].map(card)}</CalloutStack>,
  );
  expect(html.match(/<li/g)?.length).toBe(2);
  expect(html).toContain("還有 2 項");
  // The ✕ follows the card's own button, never inside it.
  expect(html).toContain('</button><button type="button" aria-label="略過：事項 1"');
  expect(renderToStaticMarkup(<CalloutStack label="待處理">{[null]}</CalloutStack>)).toBe("");
});
