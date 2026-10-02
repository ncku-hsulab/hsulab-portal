import nodemailer from "nodemailer";
import type { Config } from "./config.ts";

export type Mailer = {
  sendCode(to: string, code: string): Promise<void>;
  /** A plain account notice, e.g. after an administrator reset a sign-in method. */
  sendNotice(to: string, subject: string, text: string): Promise<void>;
};

export function createMailer(config: Config): Mailer {
  const transport =
    config.SMTP_URL && config.MAIL_FROM ? nodemailer.createTransport(config.SMTP_URL) : null;
  async function send(to: string, subject: string, text: string): Promise<void> {
    if (config.MAIL_WORKER_URL && config.MAIL_WORKER_TOKEN) {
      const response = await fetch(config.MAIL_WORKER_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.MAIL_WORKER_TOKEN}`,
        },
        body: JSON.stringify({ to, subject, text }),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      if (response.status !== 202)
        throw new Error(`Mail Worker rejected delivery (${response.status})`);
      const result: unknown = await response.json();
      if (
        !result ||
        typeof result !== "object" ||
        !("accepted" in result) ||
        result.accepted !== true
      )
        throw new Error("Mail Worker did not accept delivery");
      return;
    }
    if (!transport) throw new Error("Mail is not configured");
    await transport.sendMail({ from: config.MAIL_FROM, to, subject, text });
  }
  return {
    async sendCode(to, code) {
      await send(
        to,
        "HsuLab 登入驗證碼",
        `您的 HsuLab 登入驗證碼是 ${code}。10 分鐘內有效；若不是您本人操作，請忽略此信。`,
      );
    },
    sendNotice: send,
  };
}
