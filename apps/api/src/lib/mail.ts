import nodemailer from "nodemailer";
import { z } from "zod";
import type { Config } from "./config.ts";

export class MailFailure extends Error {
  readonly kind: "rejected" | "limited" | "unknown";
  readonly code: string;
  readonly retryAt: Date | undefined;
  constructor(kind: "rejected" | "limited" | "unknown", code: string, retryAt?: Date) {
    super(code);
    this.name = "MailFailure";
    this.kind = kind;
    this.code = code;
    this.retryAt = retryAt;
  }
}

const receiptSchema = z.object({
  accepted: z.literal(true),
  messageId: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[^\r\n\0]+$/),
});

/** Receipt parsing is bounded even if an upstream returns a large or broken response. */
async function receipt(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new MailFailure("unknown", "Mail Worker did not accept delivery");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4096) {
        await reader.cancel();
        throw new MailFailure("unknown", "Mail Worker receipt too large");
      }
      chunks.push(value);
    }
    const result = receiptSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (!result.success) throw new MailFailure("unknown", "Mail Worker did not accept delivery");
    return { messageId: result.data.messageId };
  } catch (error) {
    if (error instanceof MailFailure) throw error;
    throw new MailFailure("unknown", "Mail Worker receipt unavailable");
  } finally {
    reader.releaseLock();
  }
}

/**
 * Reserved addresses (RFC 2606 `.invalid`), e.g. an automation test account's
 * `<username>@automation.invalid`: never handed to a mail provider.
 */
export const undeliverableAddress = (to: string) => /\.invalid$/i.test(to.trim());

export type Mailer = {
  sendCode(to: string, code: string): Promise<void>;
  /** A plain account notice, e.g. after an administrator reset a sign-in method. */
  sendNotice(to: string, subject: string, text: string): Promise<void>;
};

/** Provider acceptance only; neither SMTP nor a Worker receipt proves inbox delivery. */
export function createMailTransport(config: Config) {
  const transport =
    config.SMTP_URL && config.MAIL_FROM ? nodemailer.createTransport(config.SMTP_URL) : null;
  return async (to: string, subject: string, text: string): Promise<{ messageId: string }> => {
    if (undeliverableAddress(to)) throw new MailFailure("rejected", "Reserved .invalid address");
    if (config.MAIL_WORKER_URL && config.MAIL_WORKER_TOKEN) {
      let response: Response;
      try {
        response = await fetch(config.MAIL_WORKER_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.MAIL_WORKER_TOKEN}`,
          },
          body: JSON.stringify({ to, subject, text }),
          signal: AbortSignal.timeout(10_000),
          redirect: "error",
        });
      } catch {
        throw new MailFailure("unknown", "Mail Worker acceptance unknown");
      }
      if (response.status === 202) return receipt(response);
      await response.body?.cancel();
      if (response.status === 429) {
        const value = response.headers.get("Retry-After");
        const seconds = value && /^\d+$/.test(value) ? Number(value) : null;
        const date = value && seconds === null ? Date.parse(value) : NaN;
        const retryMs = seconds !== null ? Date.now() + seconds * 1000 : date;
        // Never shorten a valid Retry-After; the job's own expiry limits how long it can wait.
        const retryAt = new Date(
          Math.min(
            8640000000000000,
            Math.max(Date.now() + 1000, Number.isNaN(retryMs) ? Date.now() + 60000 : retryMs),
          ),
        );
        throw new MailFailure("limited", "Mail Worker rejected delivery (429)", retryAt);
      }
      throw new MailFailure(
        response.status >= 400 && response.status < 500 && response.status !== 408
          ? "rejected"
          : "unknown",
        `Mail Worker response (${response.status})`,
      );
    }
    if (!transport) throw new MailFailure("rejected", "Mail is not configured");
    try {
      const result = await transport.sendMail({ from: config.MAIL_FROM, to, subject, text });
      if (!result.messageId) throw new MailFailure("unknown", "SMTP acceptance unknown");
      return { messageId: result.messageId };
    } catch (error) {
      if (error instanceof MailFailure) throw error;
      throw new MailFailure("unknown", "SMTP acceptance unknown");
    }
  };
}

export function createMailer(config: Config): Mailer {
  const send = createMailTransport(config);
  return {
    async sendCode(to, code) {
      await send(
        to,
        "HsuLab 登入驗證碼",
        `您的 HsuLab 登入驗證碼是 ${code}。10 分鐘內有效；若不是您本人操作，請忽略此信。`,
      );
    },
    async sendNotice(to, subject, text) {
      await send(to, subject, text);
    },
  };
}
