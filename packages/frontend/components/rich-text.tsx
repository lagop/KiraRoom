import { Fragment, type ReactNode } from "react";
import { richSegments } from "@/lib/rich-text";
import type { TextParams } from "@/lib/translate";

/**
 * A catalogue sentence with marked parts (lib/rich-text.ts), each mark drawn
 * by the page: <RichText text={t("…")} params={{ salon }} marks={{ b: (c) => <strong>{c}</strong> }} />.
 * A mark the page does not draw is shown as plain text.
 */
export function RichText({
  text,
  params,
  marks,
}: {
  text: string;
  params?: TextParams;
  marks: Record<string, (content: string) => ReactNode>;
}) {
  return (
    <>
      {richSegments(text, params).map((segment, i) => (
        <Fragment key={i}>
          {segment.tag && marks[segment.tag] ? marks[segment.tag](segment.text) : segment.text}
        </Fragment>
      ))}
    </>
  );
}

export const bold = { b: (content: string) => <strong>{content}</strong> };
