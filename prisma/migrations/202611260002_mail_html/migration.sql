-- Sanitized message HTML for the sandboxed reader. Existing mail starts at sanitizer 0 and
-- is rebuilt from its stored original the first time it is opened.
ALTER TABLE "MailMessage" ADD COLUMN "html" TEXT;
ALTER TABLE "MailMessage" ADD COLUMN "htmlSanitizer" INTEGER NOT NULL DEFAULT 0;
