"use client";

import { useEffect, useState } from "react";
import { CopilotPanel } from "./copilot-panel";
import { MobileCopilotShell } from "./mobile-copilot-shell";
import { usePhoneWidth, useStandaloneApp } from "@/lib/use-installed-app";

/**
 * P2A-staff-copilot: focused page view (full-width panel). Mirrors the
 * `CopilotPanel` component in full-page mode so users who prefer a
 * dedicated page over a slide-over still get the same experience.
 *
 * On a phone, and in the installed app (where it opens), it is a chat that
 * fills the screen (mobile-copilot-shell.tsx).
 */
export default function CopilotPage() {
  const standalone = useStandaloneApp();
  const phone = usePhoneWidth();
  // The layout depends on the device, known after mount: nothing before, so
  // the chat does not load twice.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  if (standalone || phone) return <MobileCopilotShell standalone={standalone} />;

  return (
    <div className="h-[calc(100vh-4rem)] bg-gradient-to-br from-purple-50 via-white to-blue-50">
      <div className="max-w-3xl mx-auto h-full bg-white border border-gray-200 shadow-sm">
        <CopilotPanel fullPage quickPrompts />
      </div>
    </div>
  );
}
