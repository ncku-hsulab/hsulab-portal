import { expect, test } from "bun:test";
import {
  ALL_MAILBOXES,
  filterMessages,
  linkedMessageId,
  trashExpiresAt,
  unreadCount,
} from "../src/features/mailbox/model";
import { sampleMailboxes, sampleMessages } from "../src/features/mailbox/sample-data";

test("trash leaves normal folders and unread counts, restores original state, expires after 30 elapsed days", () => {
  const original = sampleMessages.find((message) => message.id === "m-01")!;
  const trashedAt = "2026-10-02T09:00:00+08:00";
  const messages = [{ ...original, trashedAt }];
  const filter = { mailboxId: ALL_MAILBOXES, query: "", unreadOnly: false };
  for (const folder of ["inbox", "starred", "archive"] as const) {
    expect(filterMessages(messages, sampleMailboxes, { ...filter, folder })).toHaveLength(0);
  }
  expect(filterMessages(messages, sampleMailboxes, { ...filter, folder: "trash" })).toHaveLength(1);
  expect(unreadCount(messages, sampleMailboxes, ALL_MAILBOXES)).toBe(0);
  expect(
    filterMessages(messages, sampleMailboxes, { ...filter, mailboxId: "box-me", folder: "trash" }),
  ).toHaveLength(0);
  const restored = [{ ...messages[0]!, trashedAt: null }];
  expect(filterMessages(restored, sampleMailboxes, { ...filter, folder: "inbox" })).toHaveLength(1);
  expect(filterMessages(restored, sampleMailboxes, { ...filter, folder: "starred" })).toHaveLength(
    1,
  );
  expect(filterMessages(restored, sampleMailboxes, { ...filter, folder: "trash" })).toHaveLength(0);
  expect(unreadCount(restored, sampleMailboxes, ALL_MAILBOXES)).toBe(1);
  expect(Date.parse(trashExpiresAt(trashedAt)) - Date.parse(trashedAt)).toBe(
    30 * 24 * 60 * 60 * 1000,
  );
});

test("a notification's message link names one message id", () => {
  const id = "0b6a4f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
  expect(linkedMessageId(`/mailbox/m/${id}`)).toBe(id);
  expect(linkedMessageId(`/mailbox/m/${id.toUpperCase()}/`)).toBe(id);
  expect(linkedMessageId("/mailbox")).toBeNull();
  expect(linkedMessageId("/mailbox/m/not-an-id")).toBeNull();
  expect(linkedMessageId(`/mailbox/m/${id}/raw`)).toBeNull();
});
