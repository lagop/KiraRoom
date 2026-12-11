"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { HelpCircle } from "lucide-react";
import { useTranslations } from "@/lib/use-translation";
import { openHelpPanel } from "@/lib/help-panel";

interface HelpHintProps {
  /** What it explains, for the button's name: «Ayuda: {topic}». */
  topic: string;
  /** One plain sentence. */
  text: string;
  /** The help article «Saber más» opens (in the «?» panel). */
  slug: string;
  /** Colours of the «?» (grey by default). */
  className?: string;
}

/**
 * A small «?» next to a hard concept: one sentence on hover, focus or tap,
 * and «Saber más», which opens the article in the header's «?» panel
 * (a new tab or Ctrl+clic open its page). The sentence is also the button's
 * description, so a screen reader hears it without opening anything.
 */
export function HelpHint({ topic, text, slug, className = "text-gray-400 hover:text-violet-700" }: HelpHintProps) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const descId = useId();
  const linkRef = useRef<HTMLAnchorElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Opened by a click or a tap: focus goes to «Saber más». By hover or focus: it stays put.
  const focusLink = useRef(false);
  // «Saber más» opened the panel: focus stays there, not back on the «?».
  const toPanel = useRef(false);

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 200);
  };
  useEffect(() => cancelClose, []);

  const learnMore = (e: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window: the article's own page.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    toPanel.current = true;
    setOpen(false);
    openHelpPanel({ tab: "ayuda", slug });
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <span id={descId} className="sr-only">
        {text}
      </span>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={t("helpHint.label", { topic })}
          aria-describedby={descId}
          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full align-middle focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${className}`}
          onPointerEnter={(e) => {
            if (e.pointerType !== "mouse") return;
            cancelClose();
            focusLink.current = false;
            setOpen(true);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") closeSoon();
          }}
          onFocus={(e) => {
            if (!e.currentTarget.matches(":focus-visible")) return;
            // A blur just before (Tab away and back) must not close it.
            cancelClose();
            focusLink.current = false;
            setOpen(true);
          }}
          onBlur={(e) => {
            if (!contentRef.current?.contains(e.relatedTarget as Node | null)) closeSoon();
          }}
          onClick={(e) => {
            // Radix toggles on click; a click always shows it and moves to «Saber más».
            e.preventDefault();
            cancelClose();
            if (open) linkRef.current?.focus();
            else {
              focusLink.current = true;
              setOpen(true);
            }
          }}
        >
          <HelpCircle className="h-4 w-4" aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={contentRef}
          side="top"
          align="center"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (focusLink.current) linkRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            if (toPanel.current) e.preventDefault();
            toPanel.current = false;
          }}
          onPointerEnter={cancelClose}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") closeSoon();
          }}
          className="z-[60] max-w-[18rem] rounded-lg border border-gray-200 bg-white p-3 text-sm leading-snug text-gray-700 shadow-lg"
        >
          <p>{text}</p>
          <a
            ref={linkRef}
            href={`/dashboard/ayuda/${slug}`}
            onClick={learnMore}
            className="mt-2 inline-block font-medium text-violet-700 underline underline-offset-2 hover:text-violet-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded"
          >
            {t("helpHint.more")}
          </a>
          <Popover.Arrow className="fill-white" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
