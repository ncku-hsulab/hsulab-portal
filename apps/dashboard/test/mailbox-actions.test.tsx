import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@ncku-hsulab/ui/tooltip";
import { MessageList } from "../src/features/mailbox/components/message-list";
import { MessageAddresses } from "../src/features/mailbox/components/mailbox-addresses";
import { sampleMessages } from "../src/features/mailbox/sample-data";
import type { MailMessage } from "../src/features/mailbox/model";

const message = sampleMessages[0]!;

function row(item: MailMessage) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <MessageList
        messages={[item]}
        label="信件"
        selectedId={null}
        showRecipient
        onOpen={() => {}}
        onArchive={async () => {}}
      />
    </TooltipProvider>,
  );
}

test("the row offers the matching reversible action and never swipes trash", () => {
  expect(row({ ...message, archived: false })).toContain(
    `aria-label="封存信件：${message.subject}"`,
  );
  expect(row({ ...message, archived: true })).toContain(
    `aria-label="移回收件匣信件：${message.subject}"`,
  );
  const trash = row({ ...message, trashedAt: message.receivedAt });
  expect(trash).not.toContain("data-delete");
  expect(trash).toContain("data-mail-row");
});

test("the reader starts with names and only discloses full addresses on request", () => {
  const html = renderToStaticMarkup(
    <MessageAddresses message={message} mailboxLabel="實驗室公用" />,
  );
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain(message.from.name);
  expect(html).toContain("實驗室公用");
  expect(html).not.toContain(message.from.address);
  expect(html).not.toContain(message.recipient);
});
