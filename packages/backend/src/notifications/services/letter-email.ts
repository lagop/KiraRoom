import { escapeHtml } from "../../common/html-escape";

/**
 * An email written like a letter: KiraRoom's founder to one person. Plain
 * paragraphs on white, one button at most and no header, so it reads as
 * written by somebody (and somebody answers: replies go to a mailbox that is
 * read). The panel's notices keep their own layout (email.service.ts).
 *
 * Every text here is plain: it is escaped once, and a line break inside a
 * paragraph stays one.
 */
export interface Letter {
  hello: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  /** After the button. */
  closing?: string[];
  signature: string;
  footer: string;
  unsubscribe?: { label: string; url: string };
}

const P = `style="font-size:15px;line-height:1.6;margin:0 0 14px 0;"`;

export function letterEmail(l: Letter): { html: string; text: string } {
  const p = (s: string) => `<p ${P}>${escapeHtml(s).replace(/\n/g, "<br>")}</p>`;
  const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;padding:24px 20px;">
    ${p(l.hello)}
    ${l.paragraphs.map(p).join("\n    ")}
    ${
      l.button
        ? `<p style="margin:20px 0;"><a href="${escapeHtml(l.button.url)}" style="display:inline-block;background:#4f46e5;border-radius:8px;padding:12px 22px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${escapeHtml(l.button.label)}</a></p>`
        : ""
    }
    ${(l.closing ?? []).map(p).join("\n    ")}
    ${p(l.signature)}
    <p style="font-size:12px;color:#64748b;line-height:1.5;margin:28px 0 0 0;border-top:1px solid #e2e8f0;padding-top:12px;">${escapeHtml(l.footer)}${
      l.unsubscribe ? ` · <a href="${escapeHtml(l.unsubscribe.url)}" style="color:#64748b;">${escapeHtml(l.unsubscribe.label)}</a>` : ""
    }</p>
  </div>
</body>
</html>`.trim();
  const text = [
    l.hello,
    ...l.paragraphs,
    ...(l.button ? [`${l.button.label}: ${l.button.url}`] : []),
    ...(l.closing ?? []),
    l.signature,
    "--",
    l.footer,
    ...(l.unsubscribe ? [`${l.unsubscribe.label}: ${l.unsubscribe.url}`] : []),
  ].join("\n\n");
  return { html, text };
}
