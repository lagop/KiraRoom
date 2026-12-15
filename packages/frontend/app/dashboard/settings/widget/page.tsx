"use client";

import { useEffect, useState } from "react";
import {
  Copy,
  QrCode,
  Trash2,
  RefreshCw,
  Code as CodeIcon,
  ExternalLink,
  Pencil,
} from "lucide-react";
import apiClient, {
  WidgetInstance,
  Service,
  Professional,
} from "@/lib/api";
import { useToast } from "@/components/ui/use-toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  draftFrom,
  parseOrigins,
  suggestedOrigins,
  toggleId,
  widgetUpdateFrom,
  type WidgetDraft,
} from "@/lib/widget-edit";
import { validHexColor } from "@/lib/embed-theme";
import { RichText } from "@/components/rich-text";
import { useSalonDateLocale } from "@/lib/salon-money";
import { useTranslations } from "@/lib/use-translation";

/** The widget's default colour, the app's purple (no theme). */
const DEFAULT_WIDGET_COLOR = "#9333ea";

/** Said wherever the allowed sites are edited and the list is empty. */
function AnySiteWarning() {
  const t = useTranslations();
  return (
    <p role="status" className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">
      {t("settings.widget.anySiteWarning")}
    </p>
  );
}

/** The widget's main colour: a picker plus "use the default". */
function ColorField({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const t = useTranslations();
  const valid = validHexColor(value);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-1">
        {t("settings.widget.colorLabel")}
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id={id}
          type="color"
          value={valid ?? DEFAULT_WIDGET_COLOR}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-14 cursor-pointer rounded border border-gray-300"
        />
        <span className="text-sm text-gray-600">{valid ?? t("settings.widget.colorDefault")}</span>
        {valid && (
          <button type="button" onClick={() => onChange("")} className="text-sm text-purple-600 hover:underline">
            {t("settings.widget.colorUseDefault")}
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-gray-500">{t("settings.widget.colorHint")}</p>
    </div>
  );
}
// The iframe, named for the salon, and the script that sizes it to the widget.
import { buildEmbedSnippet } from "@/lib/embed-snippet";

export default function WidgetSettingsPage() {
  const t = useTranslations();
  const dateLocale = useSalonDateLocale();
  const { toast } = useToast();
  const [instances, setInstances] = useState<WidgetInstance[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [allowedOriginsText, setAllowedOriginsText] = useState("");
  const [primaryColor, setPrimaryColor] = useState("");
  // The salon's website and live domains, offered as the new widget's
  // allowed sites (filled in once, the salon can change them).
  const [suggested, setSuggested] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  // The widget being edited (allowed sites, services, professionals).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<WidgetDraft | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  // The widget about to be revoked, confirmed in the panel's dialog.
  const [pendingRevoke, setPendingRevoke] = useState<WidgetInstance | null>(null);
  const [revoking, setRevoking] = useState(false);
  // For the iframe title in the snippet ("Reservar cita en <salón>").
  const [salonName, setSalonName] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      setInstances(await apiClient.listWidgetInstances());
      // For the editor's pickers.
      try {
        const svcs = await apiClient.getServices();
        setServices(svcs);
      } catch {
        setServices([]);
      }
      let website: string | null = null;
      try {
        const tenant = await apiClient.getTenant();
        setSalonName(tenant.name ?? null);
        website = tenant.website ?? null;
      } catch {
        setSalonName(null);
      }
      try {
        setSuggested(suggestedOrigins(website, await apiClient.getWebDomain()));
      } catch {
        setSuggested(suggestedOrigins(website, null));
      }
      try {
        const profs = await apiClient.getProfessionals();
        setProfessionals(profs);
      } catch {
        setProfessionals([]);
      }
    } catch (err) {
      console.error(err);
      toast({ title: t("settings.widget.loadFailed"), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Offer the salon's own sites in the new widget's list, until it types.
  const [originsTouched, setOriginsTouched] = useState(false);
  useEffect(() => {
    if (!originsTouched && suggested.length > 0) setAllowedOriginsText(suggested.join("\n"));
  }, [suggested, originsTouched]);

  async function handleCreate() {
    if (!name.trim()) {
      toast({ title: t("settings.widget.nameRequired"), variant: "destructive" });
      return;
    }
    setCreating(true);
    try {
      const allowedOrigins = parseOrigins(allowedOriginsText);
      const color = validHexColor(primaryColor);
      await apiClient.createWidgetInstance({
        name: name.trim(),
        allowedOrigins,
        ...(color ? { theme: { primaryColor: color } } : {}),
      });
      setName("");
      setAllowedOriginsText(suggested.join("\n"));
      setOriginsTouched(false);
      setPrimaryColor("");
      toast({ title: t("settings.widget.created") });
      await load();
    } catch (err: any) {
      toast({
        title: t("settings.widget.createFailed"),
        description: err?.message,
        variant: "destructive",
      });
    } finally {
      setCreating(false);
    }
  }

  async function performRevoke() {
    if (!pendingRevoke) return;
    setRevoking(true);
    try {
      await apiClient.revokeWidgetInstance(pendingRevoke.id);
      toast({ title: t("settings.widget.revoked") });
      await load();
    } catch (err: any) {
      toast({ title: err?.message ?? t("common.error"), variant: "destructive" });
    } finally {
      setRevoking(false);
      setPendingRevoke(null);
    }
  }

  function startEdit(w: WidgetInstance) {
    setEditingId(w.id);
    setDraft(draftFrom(w));
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(null);
  }

  async function saveEdit() {
    if (!editingId || !draft) return;
    setSavingEdit(true);
    try {
      await apiClient.updateWidgetInstance(editingId, widgetUpdateFrom(draft, { services, professionals }));
      toast({ title: t("settings.widget.updated"), description: t("settings.widget.updatedBody") });
      cancelEdit();
      await load();
    } catch (err: any) {
      toast({ title: t("settings.widget.saveFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setSavingEdit(false);
    }
  }

  function copy(text: string, label = t("settings.widget.copied")) {
    navigator.clipboard.writeText(text).then(
      () => toast({ title: label }),
      () => toast({ title: t("settings.widget.copyFailed"), variant: "destructive" }),
    );
  }

  const frontendUrl =
    typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("settings.widget.title")}</h1>
        <p className="text-gray-500 mt-1">
          <RichText
            text={t("settings.widget.intro")}
            marks={{
              a: (content) => (
                <a href="/dashboard/compartir" className="text-purple-600 hover:underline">
                  {content}
                </a>
              ),
            }}
          />
        </p>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-6">
        <h2 className="font-semibold text-gray-900 mb-4">{t("settings.widget.createTitle")}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t("settings.widget.nameLabel")}
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("settings.widget.namePlaceholder")}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t("settings.widget.originsLabel")}
            </label>
            <textarea
              value={allowedOriginsText}
              onChange={(e) => {
                setOriginsTouched(true);
                setAllowedOriginsText(e.target.value);
              }}
              rows={3}
              placeholder={"https://misalon.com\nhttps://misalon.es"}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
            />
            <p className="mt-1 text-xs text-gray-500">
              {t("settings.widget.originsHint")}
              {suggested.length > 0 && ` ${t("settings.widget.originsSuggested")}`}
            </p>
            {parseOrigins(allowedOriginsText).length === 0 && <AnySiteWarning />}
          </div>
          <ColorField id="widget-new-color" value={primaryColor} onChange={setPrimaryColor} />
        </div>
        <div className="flex justify-end mt-4">
          <button
            onClick={handleCreate}
            disabled={creating}
            className="bg-purple-600 text-white px-4 py-2 rounded-lg hover:bg-purple-700 transition disabled:opacity-50"
          >
            {creating ? t("settings.widget.creating") : t("settings.widget.create")}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-gray-900">{t("settings.widget.activeTitle")}</h2>
          <button
            onClick={load}
            className="text-gray-500 hover:text-gray-700"
            title={t("settings.widget.reload")}
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
        {loading ? (
          <div className="text-gray-500 text-sm">{t("settings.widget.loading")}</div>
        ) : instances.length === 0 ? (
          <div className="text-gray-500 text-sm">{t("settings.widget.empty")}</div>
        ) : (
          <div className="space-y-4">
            {instances.map((w) => {
              const snippet = w.token
                ? buildEmbedSnippet(w.token, frontendUrl || "https://app.kiraroom.net", salonName)
                : "";
              return (
                <div
                  key={w.id}
                  className="border border-gray-200 rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium text-gray-900">{w.name}</div>
                      <div className="text-xs text-gray-500">
                        {t("settings.widget.bookings", { count: w.bookCount ?? 0 })}{" "}
                        {w.lastUsedAt
                          ? t("settings.widget.lastUsed", { date: new Date(w.lastUsedAt).toLocaleString(dateLocale) })
                          : t("settings.widget.neverUsed")}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => (editingId === w.id ? cancelEdit() : startEdit(w))}
                        className="text-gray-600 hover:bg-gray-50 p-2 rounded-lg"
                        title={t("common.edit")}
                        aria-label={t("settings.widget.editAria", { name: w.name })}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setPendingRevoke(w)}
                        className="text-red-600 hover:bg-red-50 p-2 rounded-lg"
                        title={t("settings.widget.revoke")}
                        aria-label={t("settings.widget.revokeAria", { name: w.name })}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {editingId === w.id && draft && (
                    <WidgetEditor
                      draft={draft}
                      onChange={setDraft}
                      services={services}
                      professionals={professionals}
                      saving={savingEdit}
                      onSave={saveEdit}
                      onCancel={cancelEdit}
                    />
                  )}

                  {editingId !== w.id && (
                    <p className="text-xs text-gray-500">
                      {w.allowedOrigins.length > 0 ? (
                        t("settings.widget.onlyOn", { origins: w.allowedOrigins.join(", ") })
                      ) : (
                        <span data-test="widget-any-site" className="font-medium text-amber-700">
                          {t("settings.widget.anySite")}
                        </span>
                      )}
                      {w.services.length > 0 ? ` ${t("settings.widget.servicesCount", { count: w.services.length })}` : ""}
                      {w.professionals.length > 0
                        ? ` ${t("settings.widget.professionalsCount", { count: w.professionals.length })}`
                        : ""}
                    </p>
                  )}

                  {w.token && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-gray-500 mb-1">
                          <CodeIcon className="inline w-3 h-3 mr-1" /> {t("settings.widget.snippet")}
                        </label>
                        <div className="flex items-start gap-2">
                          <pre className="flex-1 bg-gray-50 border border-gray-200 rounded p-2 text-xs overflow-x-auto">
                            {snippet}
                          </pre>
                          <button
                            onClick={() => copy(snippet, t("settings.widget.htmlCopied"))}
                            className="bg-gray-100 hover:bg-gray-200 p-2 rounded"
                            title={t("settings.widget.copy")}
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-gray-500 mb-1">
                          {t("settings.widget.directUrl")}
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            readOnly
                            value={`${frontendUrl}/embed/${w.token}`}
                            className="flex-1 bg-gray-50 border border-gray-200 rounded px-2 py-1 text-xs"
                          />
                          <button
                            onClick={() =>
                              copy(
                                `${frontendUrl}/embed/${w.token}`,
                                t("settings.widget.urlCopied"),
                              )
                            }
                            className="bg-gray-100 hover:bg-gray-200 p-2 rounded"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <a
                            href={`${frontendUrl}/embed/${w.token}`}
                            target="_blank"
                            rel="noreferrer"
                            className="bg-gray-100 hover:bg-gray-200 p-2 rounded"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <QrCode className="w-4 h-4 text-gray-500" />
                        <a href="/dashboard/compartir" className="text-purple-600 hover:underline text-sm">
                          {t("settings.widget.shareLink")}
                        </a>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!pendingRevoke}
        title={t("settings.widget.revokeConfirmTitle", { name: pendingRevoke?.name ?? "" })}
        description={t("settings.widget.revokeConfirmBody")}
        confirmLabel={t("settings.widget.revokeConfirm")}
        destructive
        loading={revoking}
        onCancel={() => setPendingRevoke(null)}
        onConfirm={performRevoke}
      />
    </div>
  );
}

/** Allowed sites, services and professionals of an existing widget; its code does not change. */
function WidgetEditor({
  draft,
  onChange,
  services,
  professionals,
  saving,
  onSave,
  onCancel,
}: {
  draft: WidgetDraft;
  onChange: (d: WidgetDraft) => void;
  services: Service[];
  professionals: Professional[];
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  const bookable = services.filter((s) => s.isActive !== false);
  const team = professionals.filter((p) => p.isActive !== false);
  return (
    <div className="rounded-lg border border-purple-100 bg-purple-50/40 p-4 space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          {t("settings.widget.originsLabel")}
        </label>
        <textarea
          value={draft.allowedOriginsText}
          onChange={(e) => onChange({ ...draft, allowedOriginsText: e.target.value })}
          rows={3}
          placeholder={"https://misalon.com\nhttps://misalon.es"}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
        />
        {parseOrigins(draft.allowedOriginsText).length === 0 && <AnySiteWarning />}
      </div>
      <ColorField
        id="widget-edit-color"
        value={draft.primaryColor ?? ""}
        onChange={(v) => onChange({ ...draft, primaryColor: v })}
      />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <PickList
          legend={t("settings.widget.servicesLegend")}
          items={bookable.map((s) => ({ id: s.id, label: s.name }))}
          selected={draft.services}
          onToggle={(id) => onChange({ ...draft, services: toggleId(draft.services, id) })}
          empty={t("settings.widget.noServices")}
        />
        <PickList
          legend={t("settings.widget.professionalsLegend")}
          items={team.map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName ?? ""}`.trim() }))}
          selected={draft.professionals}
          onToggle={(id) => onChange({ ...draft, professionals: toggleId(draft.professionals, id) })}
          empty={t("settings.widget.noProfessionals")}
        />
      </div>
      <p className="text-xs text-gray-500">{t("settings.widget.codeUnchanged")}</p>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          className="bg-purple-600 text-white px-3 py-1.5 rounded-lg text-sm hover:bg-purple-700 disabled:opacity-50"
        >
          {saving ? t("settings.widget.saving") : t("settings.widget.saveChanges")}
        </button>
      </div>
    </div>
  );
}

function PickList({
  legend,
  items,
  selected,
  onToggle,
  empty,
}: {
  legend: string;
  items: Array<{ id: string; label: string }>;
  selected: string[];
  onToggle: (id: string) => void;
  empty: string;
}) {
  return (
    <fieldset>
      <legend className="block text-sm font-medium text-gray-700 mb-1">{legend}</legend>
      {items.length === 0 ? (
        <p className="text-xs text-gray-500">{empty}</p>
      ) : (
        <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2 space-y-1">
          {items.map((i) => (
            <label key={i.id} className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={selected.includes(i.id)}
                onChange={() => onToggle(i.id)}
                className="h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
              />
              <span className="truncate">{i.label}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}