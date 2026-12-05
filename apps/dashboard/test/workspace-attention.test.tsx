import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Callout, CalloutStack } from "../src/components/callout";
import { signingAction, workspaceAttention } from "../src/features/overview/model";

const none = { pendingRequests: 0, signing: null, passkeys: 1, tokens: [] } as const;
const ids = (input: Parameters<typeof workspaceAttention>[0]) =>
  workspaceAttention(input).map((item) => `${item.id}:${item.title}`);

test("no Passkey is one item, which mentions signing only when signing is needed", () => {
  const plain = workspaceAttention({ ...none, passkeys: 0 });
  expect(plain.map((item) => item.title)).toEqual(["新增 Passkey"]);
  expect(plain[0]!.detail).toBe("用來簽署與登入，比密碼安全");
  const signer = workspaceAttention({ ...none, passkeys: 0, signing: "add" });
  expect(signer.map((item) => item.title)).toEqual(["新增 Passkey"]);
  expect(signer[0]!.detail).toBe("用來簽署機器的設定，也能登入");
});

test("a Passkey that stopped signing asks for a new one; one that can sign is turned on", () => {
  expect(ids({ ...none, signing: "add" })).toEqual(["signing-passkey-new:新增 Passkey 來簽署"]);
  expect(ids({ ...none, signing: "open" })).toEqual(["signing-device:開啟 Passkey 簽署"]);
  expect(ids(none)).toEqual([]);
});

test("every item says why in one line", () => {
  const items = workspaceAttention(
    {
      pendingRequests: 2,
      signing: "open",
      passkeys: 1,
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
  expect(items.map((item) => item.id)).toEqual(["connect-requests", "signing-device", "tokens"]);
  for (const item of items) expect(item.detail?.length).toBeGreaterThan(0);
});

test("signingAction: only a Passkey that never stopped signing can start again", () => {
  const revoked = { kind: "PASSKEY", credentialId: "a", revokedAt: "2026-12-05T00:00:00Z" };
  expect(signingAction([{ credentialId: "a", canSign: true }], [revoked])).toBe("add");
  expect(
    signingAction(
      [
        { credentialId: "a", canSign: true },
        { credentialId: "b", canSign: true },
      ],
      [revoked],
    ),
  ).toBe("open");
  expect(signingAction([{ credentialId: "b", canSign: false }], [])).toBe("add");
  expect(signingAction([{ credentialId: "b", canSign: true }], [])).toBe("open");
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
