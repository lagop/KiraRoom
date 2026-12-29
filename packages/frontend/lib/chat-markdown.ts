/**
 * The little markdown the virtual receptionist writes, parsed into plain
 * data the chat widget renders as React elements (never as HTML, so nothing
 * in a reply can inject markup).
 *
 * The widget printed replies as one paragraph of raw text: "**Lunes a
 * viernes:**" with its asterisks, and a list of times run together on one
 * line, because the newlines were collapsed.
 *
 * Supported: **bold** and *bold* (the prompts use WhatsApp's single-asterisk
 * bold, since the same templates serve WhatsApp), "#" headings as bold
 * lines, "-", "*" or "•" bullet lists, "1." or "1)" numbered lists, line
 * breaks and blank-line paragraphs. Anything else is shown as written.
 *
 * With `links` on (the copilot and Ayuda, never the clients' widget), also
 * [text](/dashboard/...) links to panel screens. Only paths inside the panel:
 * any other address stays as written, so a reply cannot link elsewhere.
 */

export interface ChatInline {
  text: string;
  bold?: boolean;
  /** A panel path (/dashboard/...), only when links are on. */
  href?: string;
}

export interface ChatMarkdownOptions {
  links?: boolean;
}

export type ChatBlock =
  | { type: "paragraph"; lines: ChatInline[][] }
  | { type: "list"; ordered: boolean; start: number; items: ChatInline[][] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
// **bold** first, then *bold*. The single-asterisk form must hug its text,
// so "5 * 3" or a lone "*" stays as written.
const EMPHASIS = /\*\*(.+?)\*\*|\*(\S(?:.*?\S)?)\*/g;
// [text](/dashboard/...): a panel path, letters, digits and - _ / only.
const PANEL_LINK = /\[([^\]\n]+)\]\((\/dashboard(?:\/[A-Za-z0-9_\-/]*)?)\)/g;

/**
 * A link inside a bold ("**Equipo → [Profesionales](/dashboard/...)**") taken
 * out of it: the links split the text, and each half kept its asterisks. A
 * link stands out on its own.
 */
function linksOutOfBold(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, (whole, inner: string) => {
    if (inner.search(PANEL_LINK) < 0) return whole;
    return `**${inner.replace(PANEL_LINK, "**$&**")}**`.replace(/\*\*(\s*)\*\*/g, "$1");
  });
}

export function parseInline(text: string, opts: ChatMarkdownOptions = {}): ChatInline[] {
  if (opts.links) {
    text = linksOutOfBold(text);
    const out: ChatInline[] = [];
    let last = 0;
    for (const m of text.matchAll(PANEL_LINK)) {
      const at = m.index ?? 0;
      if (at > last) out.push(...parseInline(text.slice(last, at)));
      out.push({ text: m[1].replace(/\*/g, ""), href: m[2] });
      last = at + m[0].length;
    }
    if (last < text.length) out.push(...parseInline(text.slice(last)));
    return out;
  }
  const out: ChatInline[] = [];
  let last = 0;
  for (const m of text.matchAll(EMPHASIS)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: m[1] ?? m[2], bold: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export function parseChatMarkdown(text: string, opts: ChatMarkdownOptions = {}): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  let paragraph: ChatInline[][] | null = null;
  let list: { ordered: boolean; start: number; items: ChatInline[][] } | null = null;

  const close = () => {
    if (paragraph) blocks.push({ type: "paragraph", lines: paragraph });
    if (list) blocks.push({ type: "list", ordered: list.ordered, start: list.start, items: list.items });
    paragraph = null;
    list = null;
  };

  for (const raw of (text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      close();
      continue;
    }

    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      const ordered = !!numbered;
      if (!list || list.ordered !== ordered) {
        close();
        // A numbered list keeps its own numbering: the model often puts a
        // description under "1." and goes on with "2.", which here starts
        // a new list -- that must still read 2, not 1 again.
        list = { ordered, start: numbered ? Number(numbered[1]) : 1, items: [] };
      }
      list.items.push(parseInline(bullet ? bullet[1] : numbered![2], opts));
      continue;
    }

    if (list) close();
    const heading = HEADING.exec(line);
    const inline = heading ? [{ text: heading[1].replace(/\*/g, ""), bold: true }] : parseInline(line, opts);
    if (!paragraph) paragraph = [];
    paragraph.push(inline);
  }
  close();
  return blocks;
}
