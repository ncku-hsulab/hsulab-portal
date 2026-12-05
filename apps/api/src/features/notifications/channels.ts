import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { MailFailure, type Mailer, undeliverableAddress } from "../../lib/mail.ts";
import type { PushPayload, PushSender } from "./web-push.ts";

/**
 * Outside channels behind one interface (NOTIFICATIONS-DESIGN.md §4). The delivery job only
 * understands the outcome: sent, retry (optionally not before a time), gone (nothing to
 * deliver to; skipped) or failed for good. Codes are stable identifiers, never addresses or
 * provider messages.
 */
export type DeliveryOutcome =
  | { status: "sent" }
  | { status: "retry"; code: string; notBefore?: Date | undefined }
  | { status: "gone"; code: string }
  | { status: "failed"; code: string };

export type OutgoingMessage = {
  title: string;
  body: string;
  /** Dashboard-relative deep link (push). */
  path: string;
  /** Absolute deep link (email). */
  url: string;
  tag: string;
  /**
   * Mail sent whatever the switch says, and why: security mail, or an announcement an
   * administrator marked 一定寄出. False: the person opted in.
   */
  required: false | "security" | "forced";
  actions?: PushPayload["actions"] | undefined;
  token?: string | undefined;
  forward?: PushPayload["forward"] | undefined;
};

export type Recipient = {
  id: string;
  /** Only a verified address; null otherwise. */
  email: string | null;
  devices: { id: string; endpoint: string; p256dh: string; auth: string }[];
};

export type ChannelAdapter = {
  /** Quiet hours delay this channel: push lights up a phone, email waits in the mailbox. */
  respectsQuietHours: boolean;
  send(recipient: Recipient, message: OutgoingMessage): Promise<DeliveryOutcome>;
};
export type Channels = { EMAIL: ChannelAdapter; PUSH: ChannelAdapter };

export const mailConfigured = (config: Config) =>
  Boolean(config.MAIL_WORKER_URL || (config.SMTP_URL && config.MAIL_FROM));

export function emailText(message: OutgoingMessage): string {
  return [
    message.body,
    "",
    `查看：${message.url}`,
    "",
    message.required === "security"
      ? "這是安全通知，為了保護帳號會一律寄送。"
      : message.required === "forced"
        ? "這則公告由管理員設為一定寄出。"
        : "可以在單一入口的「我的帳號 › 通知」調整通知方式。",
  ].join("\n");
}

export function createEmailChannel(config: Config, mailer: Mailer): ChannelAdapter {
  return {
    respectsQuietHours: false,
    async send(recipient, message) {
      // Unconfigured means skip, so a missing setup never piles up a backlog.
      if (!mailConfigured(config)) return { status: "gone", code: "not_configured" };
      if (!recipient.email || undeliverableAddress(recipient.email))
        return { status: "gone", code: "no_address" };
      try {
        await mailer.sendNotice(
          recipient.email,
          `[HsuLab] ${message.title}`.slice(0, 160),
          emailText(message),
        );
        return { status: "sent" };
      } catch (error) {
        if (!(error instanceof MailFailure)) return { status: "retry", code: "mail_unknown" };
        if (error.kind === "rejected") return { status: "failed", code: "mail_rejected" };
        if (error.kind === "limited")
          return { status: "retry", code: "mail_limited", notBefore: error.retryAt };
        return { status: "retry", code: "mail_unknown" };
      }
    },
  };
}

export function createPushChannel(
  db: Pick<Db, "pushSubscription">,
  sendPush: PushSender,
  enabled: boolean,
): ChannelAdapter {
  return {
    respectsQuietHours: true,
    async send(recipient, message) {
      if (!enabled) return { status: "gone", code: "not_configured" };
      if (!recipient.devices.length) return { status: "gone", code: "no_device" };
      const payload: PushPayload = {
        title: message.title,
        body: message.body,
        url: message.path,
        tag: message.tag,
        ...(message.actions?.length ? { actions: message.actions } : {}),
        ...(message.token ? { token: message.token } : {}),
        ...(message.forward?.length ? { forward: message.forward } : {}),
      };
      const now = new Date();
      const results = await Promise.all(
        recipient.devices.map(async (device) => {
          const result = await sendPush(device, payload);
          if (result === "gone") await db.pushSubscription.deleteMany({ where: { id: device.id } });
          else
            await db.pushSubscription.updateMany({
              where: { id: device.id },
              data:
                result === "sent"
                  ? { lastSuccessAt: now, failures: 0 }
                  : { failures: { increment: 1 } },
            });
          return result;
        }),
      );
      if (results.includes("sent")) return { status: "sent" };
      if (results.includes("retry")) return { status: "retry", code: "push_retry" };
      if (results.every((result) => result === "gone"))
        return { status: "gone", code: "push_gone" };
      return { status: "failed", code: "push_rejected" };
    },
  };
}
