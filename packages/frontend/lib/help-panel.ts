/**
 * The «?» panel of the dashboard header (Ayuda + Copiloto): how other parts
 * of the panel open it (a HelpHint's «Saber más» opens it on an article),
 * and which tab it remembers. Pure except openHelpPanel, tested in
 * help-panel.spec.ts.
 */

export type HelpPanelTab = "ayuda" | "copiloto";

/** Window event the header listens to; its detail is a HelpPanelRequest. */
export const HELP_PANEL_OPEN = "kira:help-panel-open";

export interface HelpPanelRequest {
  tab?: HelpPanelTab;
  /** A help article to show in the Ayuda tab. */
  slug?: string;
}

/** Where the last open tab is kept (this browser). */
export const HELP_PANEL_TAB_KEY = "kira-help-panel-tab";

/** The tab to open with: the one saved, Ayuda when none (or anything else) is. */
export function savedHelpTab(raw: string | null | undefined): HelpPanelTab {
  return raw === "copiloto" ? "copiloto" : "ayuda";
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The article a link points at ("/dashboard/ayuda/<slug>"), or null for any other link. */
export function helpSlugFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  let path = href;
  try {
    // Absolute links to this same panel count too.
    if (/^https?:\/\//i.test(href)) {
      const url = new URL(href);
      if (typeof window === "undefined" || url.origin !== window.location.origin) return null;
      path = url.pathname;
    }
  } catch {
    return null;
  }
  const m = /^\/dashboard\/ayuda\/([^/?#]+)\/?(?:[?#].*)?$/.exec(path);
  return m && SLUG.test(m[1]) ? m[1] : null;
}

/** Opens the «?» panel, on a tab or an article. */
export function openHelpPanel(request: HelpPanelRequest = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<HelpPanelRequest>(HELP_PANEL_OPEN, { detail: request }));
}
