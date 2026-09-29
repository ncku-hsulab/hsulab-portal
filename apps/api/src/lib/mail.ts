import nodemailer from "nodemailer";
import type { Config } from "./config.ts";

export type Mailer = {
  sendCode(to: string, code: string): Promise<void>;
  /** A plain account notice, e.g. after an administrator reset a sign-in method. */
  sendNotice(to: string, subject: string, text: string): Promise<void>;
};

export function createMailer(config: Config): Mailer {
  if (!config.SMTP_URL || !config.MAIL_FROM) {
    return {
      async sendCode() {
        throw new Error("SMTP is not configured");
      },
      async sendNotice() {
        throw new Error("SMTP is not configured");
      },
    };
  }
  const transport = nodemailer.createTransport(config.SMTP_URL);
  return {
    async sendCode(to, code) {
      await transport.sendMail({
        from: config.MAIL_FROM,
        to,
        subject: "HsuLab 登入驗證碼",
        text: `您的 HsuLab 登入驗證碼是 ${code}。10 分鐘內有效；若不是您本人操作，請忽略此信。`,
      });
    },
    async sendNotice(to, subject, text) {
      await transport.sendMail({ from: config.MAIL_FROM, to, subject, text });
    },
  };
}
