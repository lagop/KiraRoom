import React from "react";
import Link from "next/link";
import { ChatInline, parseChatMarkdown } from "@/lib/chat-markdown";

function Inline({ parts }: { parts: ChatInline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.href) {
          return (
            <Link key={i} href={p.href} className="font-medium text-violet-700 underline underline-offset-2 hover:text-violet-900">
              {p.text}
            </Link>
          );
        }
        return p.bold ? <strong key={i}>{p.text}</strong> : <React.Fragment key={i}>{p.text}</React.Fragment>;
      })}
    </>
  );
}

/**
 * An AI reply with its bold, line breaks and lists (see lib/chat-markdown),
 * built as React elements, never as HTML. Shared by the virtual
 * receptionist's widget and the salon copilot, which showed "**…**" as typed.
 * `links` turns [text](/dashboard/...) into links to panel screens (copilot
 * and Ayuda only).
 */
export function ChatMarkdownText({
  text,
  className = "text-sm space-y-2 break-words",
  links = false,
}: {
  text: string;
  className?: string;
  links?: boolean;
}) {
  return (
    <div className={className}>
      {parseChatMarkdown(text, { links }).map((block, i) => {
        if (block.type === "list") {
          const List = block.ordered ? "ol" : "ul";
          return (
            <List key={i} start={block.ordered ? block.start : undefined} className={`${block.ordered ? "list-decimal" : "list-disc"} pl-5 space-y-0.5`}>
              {block.items.map((item, j) => (
                <li key={j}>
                  <Inline parts={item} />
                </li>
              ))}
            </List>
          );
        }
        return (
          <p key={i}>
            {block.lines.map((line, j) => (
              <React.Fragment key={j}>
                {j > 0 && <br />}
                <Inline parts={line} />
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
