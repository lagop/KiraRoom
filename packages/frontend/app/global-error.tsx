"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/report-error";
import { translatorFor } from "@/lib/translate";

/**
 * When the root layout itself broke: this replaces the whole document, so
 * neither the app's styles nor its providers are here. In Spanish: the
 * language chosen may be part of what failed.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const t = translatorFor("es");
  useEffect(() => {
    console.error(error);
    reportError("render", error);
  }, [error]);

  return (
    <html lang="es">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0 }}>
        <main role="alert" style={{ maxWidth: 420, margin: "20vh auto 0", padding: 16, textAlign: "center" }}>
          <h1 style={{ fontSize: 22 }}>{t("errorScreen.title")}</h1>
          <p style={{ color: "#4b5563" }}>{t("errorScreen.body")}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ marginTop: 16, padding: "12px 20px", borderRadius: 8, border: 0, background: "#9333ea", color: "#fff", fontSize: 16 }}
          >
            {t("errorScreen.reload")}
          </button>
        </main>
      </body>
    </html>
  );
}
