"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, Upload, Check, AlertTriangle, FileText } from "lucide-react";
import apiClient, { ImportPreviewRow, ImportPreviewResult, ImportCommitResult, ImportRowError, ImportUpload } from "@/lib/api";
import { errorReasons, errorRowsCsv } from "@/lib/import-errors";
import { useToast } from "@/components/ui/use-toast";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import { formatMoney } from "@/lib/money-format";

type Step = "download" | "upload" | "preview" | "done";
type Kind = "clients" | "services" | "appointments";

const KINDS: Array<{ kind: Kind; labelKey: string; param: string }> = [
  { kind: "clients", labelKey: "clients.import.kinds.clients", param: "clientes" },
  { kind: "services", labelKey: "clients.import.kinds.services", param: "servicios" },
  { kind: "appointments", labelKey: "clients.import.kinds.appointments", param: "citas" },
];

/** dd/mm/yyyy, `days` from today: the example appointments must be in the future. */
function inDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

/**
 * Templates are built here, not fetched: the template URL used to open in a
 * new tab, which carries no session, so it answered 401.
 */
const TEMPLATES: Record<Kind, { filename: string; csv: string }> = {
  clients: {
    filename: "clientes-plantilla.csv",
    csv: [
      "Nombre,Apellidos,Teléfono,Email,Fecha de nacimiento,Notas",
      "María,García López,612 345 678,maria@example.com,12/05/1990,Prefiere las mañanas",
      "Pedro,Ruiz,698 765 432,,,",
    ].join("\n"),
  },
  services: {
    filename: "servicios-plantilla.csv",
    csv: [
      "Servicio,Duración,Precio,Categoría,Descripción",
      "Corte mujer,45 min,25,Peluquería,Lavado y corte",
      "Manicura semipermanente,1 h,22,Uñas,",
    ].join("\n"),
  },
  appointments: {
    filename: "citas-plantilla.csv",
    get csv() {
      return [
        "Fecha,Hora,Cliente,Teléfono,Email,Servicio,Profesional,Notas",
        `${inDays(7)},10:30,María García López,612 345 678,maria@example.com,Corte mujer,Carmen,`,
        `${inDays(9)},17:00,Pedro Ruiz,698 765 432,,Manicura semipermanente,Ana,Primera vez`,
      ].join("\n");
    },
  },
};

/** Each kind's sentences in the catalogue (clients.import.<kind>.*). */
const COPY: Record<Kind, { titleKey: string; introKey: string; columnsKey: string; exportHintKey: string }> = {
  clients: {
    titleKey: "clients.import.clients.title",
    introKey: "clients.import.clients.intro",
    columnsKey: "clients.import.clients.columns",
    exportHintKey: "clients.import.clients.exportHint",
  },
  services: {
    titleKey: "clients.import.services.title",
    introKey: "clients.import.services.intro",
    columnsKey: "clients.import.services.columns",
    exportHintKey: "clients.import.services.exportHint",
  },
  appointments: {
    titleKey: "clients.import.appointments.title",
    introKey: "clients.import.appointments.intro",
    columnsKey: "clients.import.appointments.columns",
    exportHintKey: "clients.import.appointments.exportHint",
  },
};

/** Excel on Windows saves CSV in Windows-1252; reading it as UTF-8 mangles every accent. */
async function readCsv(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(buffer) : utf8;
}

/** .xlsx goes to the server as is (base64 in the JSON body); it reads the first sheet. */
function isXlsx(file: File): boolean {
  return /\.xlsx$/i.test(file.name);
}

/** Base64 grows the file by a third and the API takes 5 MB bodies. */
const MAX_XLSX_BYTES = 3_500_000;
/** A CSV goes as text: past ~4.5 MB the 5 MB body limit refuses it. */
const MAX_CSV_BYTES = 4_500_000;

async function readBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  // In chunks: String.fromCharCode(...bytes) overflows the stack on big files.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + 0x8000)));
  }
  return btoa(binary);
}

function ImportPageContent() {
  const t = useTranslations();
  const money = useSalonMoney();
  const { toast } = useToast();
  const params = useSearchParams();
  const [kind, setKind] = useState<Kind>(KINDS.find((k) => k.param === params?.get("tipo"))?.kind ?? "clients");
  // Appointments: the old program may still be sending its own reminders.
  const [sendReminders, setSendReminders] = useState(true);
  const [step, setStep] = useState<Step>("download");
  const [file, setFile] = useState<File | null>(null);
  const [upload, setUpload] = useState<ImportUpload | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [commit, setCommit] = useState<ImportCommitResult | null>(null);
  const [busy, setBusy] = useState(false);

  function reset(next: Kind) {
    setKind(next);
    setStep("download");
    setFile(null);
    setUpload(null);
    setPreview(null);
    setCommit(null);
  }

  function downloadTemplate() {
    const { filename, csv: text } = TEMPLATES[kind];
    // BOM so Excel opens the accents correctly.
    const url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleFile(f: File) {
    if (/\.(xls|ods|numbers)$/i.test(f.name)) {
      // Read as text these would be garbage: say what to do instead.
      toast({
        title: t("clients.import.unsupportedFormat"),
        description: t("clients.import.unsupportedFormatHint"),
        variant: "destructive",
      });
      return;
    }
    if (isXlsx(f) && f.size > MAX_XLSX_BYTES) {
      toast({
        title: t("clients.import.fileTooBig"),
        description: t("clients.import.xlsxTooBigHint"),
        variant: "destructive",
      });
      return;
    }
    if (!isXlsx(f) && f.size > MAX_CSV_BYTES) {
      toast({
        title: t("clients.import.fileTooBig"),
        description: t("clients.import.csvTooBigHint"),
        variant: "destructive",
      });
      return;
    }
    setFile(f);
    setUpload(isXlsx(f) ? { xlsx: await readBase64(f) } : { csv: await readCsv(f) });
  }

  async function runDryRun() {
    if (!upload) return;
    setBusy(true);
    try {
      const name = file?.name ?? "upload.csv";
      setPreview(
        kind === "clients"
          ? await apiClient.dryRunImportClients(upload, name)
          : kind === "services"
            ? await apiClient.dryRunImportServices(upload, name)
            : await apiClient.dryRunImportAppointments(upload, name, sendReminders),
      );
      setStep("preview");
    } catch (err: any) {
      toast({ title: t("clients.import.readFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function runCommit() {
    if (!upload) return;
    setBusy(true);
    try {
      const name = file?.name ?? "upload.csv";
      setCommit(
        kind === "clients"
          ? await apiClient.commitImportClients(upload, name)
          : kind === "services"
            ? await apiClient.commitImportServices(upload, name)
            : await apiClient.commitImportAppointments(upload, name, sendReminders),
      );
      setStep("done");
      toast({ title: t("clients.import.importDone") });
    } catch (err: any) {
      toast({ title: t("clients.import.importFailed"), description: err?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  const importable = preview ? preview.stats.okCount + (preview.stats.updateCount ?? 0) : 0;

  // Room below the last button: a new salon has the «Optimiza tu salón» pill
  // fixed over that corner, and a short preview left «Importar» under it with
  // nothing to scroll.
  return (
    <div className="space-y-6 pb-28">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 truncate">{t(COPY[kind].titleKey)}</h1>
        <p className="text-gray-500 mt-1">{t(COPY[kind].introKey)}</p>
      </div>

      <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 text-sm" role="tablist">
        {KINDS.map(({ kind: k, labelKey }) => (
          <button
            key={k}
            role="tab"
            aria-selected={kind === k}
            onClick={() => reset(k)}
            className={`px-3 py-1.5 rounded-md ${kind === k ? "bg-purple-600 text-white" : "text-gray-600 hover:bg-gray-50"}`}
          >
            {t(labelKey)}
          </button>
        ))}
      </div>

      <Stepper step={step} />

      {step === "download" && (
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-3">
          <h2 className="font-semibold flex items-center gap-2">
            <FileText className="w-4 h-4 text-purple-600" /> {t("clients.import.stepPrepare")}
          </h2>
          <p className="text-sm text-gray-500">{t("clients.import.columnsLabel", { columns: t(COPY[kind].columnsKey, { example: formatMoney(25.5, money) }) })}</p>
          <p className="text-sm text-gray-500">{t(COPY[kind].exportHintKey)}</p>
          {kind === "appointments" && (
            <label className="flex items-start gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                className="mt-0.5 w-4 h-4"
                checked={sendReminders}
                onChange={(e) => setSendReminders(e.target.checked)}
              />
              <span>
                {t("clients.import.sendReminders")}
                <span className="block text-xs text-gray-500">
                  {t("clients.import.sendRemindersHint")}
                </span>
              </span>
            </label>
          )}
          <button
            onClick={downloadTemplate}
            className="bg-purple-600 text-white px-4 py-2 rounded-lg hover:bg-purple-700 inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" /> {t("clients.import.downloadTemplate")}
          </button>
          <div className="flex flex-wrap items-center justify-end gap-3 pt-3">
            <button onClick={() => setStep("upload")} className="text-purple-600 hover:underline">
              {t("clients.import.next")}
            </button>
          </div>
        </div>
      )}

      {step === "upload" && (
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-3">
          <h2 className="font-semibold flex items-center gap-2">
            <Upload className="w-4 h-4 text-purple-600" /> {t("clients.import.stepUpload")}
          </h2>
          <label className="block border-2 border-dashed border-gray-300 rounded-lg p-6 text-center cursor-pointer hover:border-purple-400">
            <input
              type="file"
              accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              aria-label={t("clients.import.fileInputLabel")}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
              }}
            />
            {file ? (
              <div>
                <Check className="w-8 h-8 text-green-600 mx-auto mb-2" />
                <div className="font-medium">{file.name}</div>
                <div className="text-xs text-gray-500">{(file.size / 1024).toFixed(1)} KB</div>
              </div>
            ) : (
              <div className="text-gray-500">{t("clients.import.pickFile")}</div>
            )}
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button onClick={() => setStep("download")} className="text-gray-500">
              {t("clients.import.back")}
            </button>
            <button
              onClick={runDryRun}
              disabled={!upload || busy}
              className="bg-purple-600 text-white px-4 py-2 rounded-lg hover:bg-purple-700 disabled:opacity-50"
            >
              {busy ? t("clients.import.reading") : t("clients.import.previewButton")}
            </button>
          </div>
        </div>
      )}

      {step === "preview" && preview && (
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
          <h2 className="font-semibold">{t("clients.import.stepReview")}</h2>
          {kind === "appointments" ? (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              <Stat label={t("clients.import.statRows")} value={preview.stats.totalRows} />
              <Stat label={t("clients.import.statNewAppointments")} value={preview.stats.okCount} color="green" />
              <Stat label={t("clients.import.statAlreadyInCalendar")} value={preview.stats.duplicateCount} color="yellow" />
              <Stat label={t("clients.import.statPastOrCancelled")} value={preview.stats.skipCount ?? 0} />
              <Stat label={t("clients.import.statWithErrors")} value={preview.stats.invalidCount} color="red" />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              <Stat label={t("clients.import.statRows")} value={preview.stats.totalRows} />
              <Stat label={t("clients.import.statNew")} value={preview.stats.okCount} color="green" />
              <Stat label={t("clients.import.statToUpdate")} value={preview.stats.updateCount ?? 0} color="green" />
              <Stat label={t("clients.import.statExistingOrRepeated")} value={preview.stats.duplicateCount} color="yellow" />
              <Stat label={t("clients.import.statWithErrors")} value={preview.stats.invalidCount} color="red" />
            </div>
          )}
          {kind === "appointments" && (
            <p className="text-sm text-gray-600">
              {preview.newClients === 1
                ? t("clients.import.newClientsOne") + " "
                : preview.newClients
                  ? t("clients.import.newClientsMany", { count: preview.newClients }) + " "
                  : ""}
              {t("clients.import.noConfirmation")}{" "}
              {sendReminders
                ? t("clients.import.remindersOn")
                : t("clients.import.remindersOff")}
            </p>
          )}
          {(preview.warnings ?? []).map((w) => (
            <div key={w} className="bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{w}</span>
            </div>
          ))}
          {preview.stats.totalRows > preview.preview.length && (
            <p className="text-xs text-gray-500">{t("clients.import.showingFirst", { count: preview.preview.length })}</p>
          )}
          <div className="overflow-x-auto border rounded">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colRow")}</th>
                  {kind === "appointments" ? (
                    <>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colDateTime")}</th>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colClient")}</th>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colService")}</th>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colProfessional")}</th>
                    </>
                  ) : kind === "clients" ? (
                    <>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colName")}</th>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colPhone")}</th>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colEmail")}</th>
                    </>
                  ) : (
                    <>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colService")}</th>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colDuration")}</th>
                      <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colPrice")}</th>
                    </>
                  )}
                  <th className="whitespace-nowrap px-2 py-1 text-left">{t("clients.import.colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {preview.preview.map((row: ImportPreviewRow) => (
                  <tr
                    key={row.rowIndex}
                    className={row.status === "invalid" ? "bg-red-50" : row.status === "duplicate" ? "bg-yellow-50" : ""}
                  >
                    <td className="px-2 py-1">{row.rowIndex}</td>
                    {kind === "appointments" ? (
                      <>
                        <td className="px-2 py-1 whitespace-nowrap">
                          {row.data.date ? row.data.date.split("-").reverse().join("/") : "—"} {row.data.time ?? ""}
                        </td>
                        <td className="px-2 py-1">{row.data.clientName || "—"}</td>
                        <td className="px-2 py-1">{row.data.service || "—"}</td>
                        <td className="px-2 py-1">{row.data.professional || "—"}</td>
                      </>
                    ) : kind === "clients" ? (
                      <>
                        <td className="px-2 py-1">
                          {row.data.firstName} {row.data.lastName}
                        </td>
                        <td className="px-2 py-1">{row.data.phone || "—"}</td>
                        <td className="px-2 py-1">{row.data.email || "—"}</td>
                      </>
                    ) : (
                      <>
                        <td className="px-2 py-1">{row.data.name}</td>
                        <td className="px-2 py-1">{row.data.duration ? t("clients.import.minutes", { minutes: row.data.duration }) : "—"}</td>
                        <td className="px-2 py-1">{row.data.price !== undefined ? formatMoney(row.data.price, money) : "—"}</td>
                      </>
                    )}
                    <td className="px-2 py-1">
                      <StatusBadge status={row.status} kind={kind} />
                      {row.note && <div className="text-xs text-gray-500 mt-1">{row.note}</div>}
                      {row.errors.length > 0 && (
                        <div className="text-xs text-red-600 mt-1">
                          {row.errors.map((e) => `${e.col}: ${e.msg}`).join("; ")}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ErrorList errors={preview.errors ?? []} filename={file?.name} />
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button onClick={() => setStep("upload")} className="text-gray-500">
              {t("clients.import.back")}
            </button>
            <button
              onClick={runCommit}
              disabled={busy || importable === 0}
              className="bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 disabled:opacity-50"
            >
              {busy ? t("clients.import.importing") : t("clients.import.importCount", { count: importable })}
            </button>
          </div>
        </div>
      )}

      {step === "done" && commit && (
        <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-3 text-center">
          <Check className="w-12 h-12 text-green-600 mx-auto" />
          <h2 className="text-xl font-semibold">{t("clients.import.importDone")}</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 max-w-xl mx-auto">
            <Stat label={t("clients.import.statRows")} value={commit.totalRows} />
            <Stat label={t("clients.import.statCreated")} value={commit.createdRows ?? commit.successRows} color="green" />
            <Stat label={t("clients.import.statUpdated")} value={commit.updatedRows ?? 0} color="green" />
            <Stat label={t("clients.import.statSkipped")} value={commit.skippedRows} color="yellow" />
          </div>
          {kind === "appointments" && (
            <p className="text-sm text-gray-600">
              {t("clients.import.alreadyInCalendar")}
              {commit.newClients === 1
                ? " " + t("clients.import.createdClientsOne")
                : commit.newClients
                  ? " " + t("clients.import.createdClientsMany", { count: commit.newClients })
                  : ""}{" "}
              <Link href="/dashboard/appointments" className="text-purple-600 hover:underline">
                {t("clients.import.seeCalendar")}
              </Link>
            </p>
          )}
          {kind === "clients" && !!commit.marketingRefusals && (
            <p className="text-sm text-gray-600">
              {commit.marketingRefusals === 1
                ? t("clients.import.marketingRefusalsOne")
                : t("clients.import.marketingRefusalsMany", { count: commit.marketingRefusals })}
            </p>
          )}
          {commit.errorRows > 0 && (
            <div className="bg-red-50 border border-red-200 rounded p-3 text-sm text-red-700 flex items-start gap-2 justify-center">
              <AlertTriangle className="w-4 h-4" />
              {commit.errorRows === 1
                ? t("clients.import.errorRowsOne")
                : t("clients.import.errorRowsMany", { count: commit.errorRows })}
            </div>
          )}
          {commit.errors && commit.errors.length > 0 && (
            <div className="text-left">
              <ErrorList errors={commit.errors} filename={file?.name} />
            </div>
          )}
          <button onClick={() => reset(kind)} className="text-purple-600 hover:underline text-sm">
            {t("clients.import.importAnother")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Every row left out, with the column and the reason (the preview table only
 * shows the first 50 rows), and the CSV to fix them and upload again.
 */
function ErrorList({ errors, filename }: { errors: ImportRowError[]; filename?: string }) {
  const t = useTranslations();
  if (errors.length === 0) return null;
  function download() {
    const base = (filename ?? "importacion").replace(/\.[^.]+$/, "");
    const url = URL.createObjectURL(new Blob([errorRowsCsv(errors, t)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}-filas-con-errores.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="border border-red-200 rounded-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-red-50 px-3 py-2">
        <span className="text-sm font-medium text-red-800">
          {errors.length === 1
            ? t("clients.import.skippedRowsOne")
            : t("clients.import.skippedRowsMany", { count: errors.length })}
        </span>
        <button
          type="button"
          onClick={download}
          className="inline-flex items-center gap-1 text-sm text-purple-700 hover:underline"
        >
          <Download className="w-4 h-4" /> {t("clients.import.downloadErrorRows")}
        </button>
      </div>
      <div className="max-h-72 overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 sticky top-0">
            <tr>
              <th className="px-2 py-1 text-left whitespace-nowrap">{t("clients.import.colRow")}</th>
              <th className="px-2 py-1 text-left">{t("clients.import.colReason")}</th>
            </tr>
          </thead>
          <tbody>
            {errors.map((e) => (
              <tr key={e.row} className="border-t border-gray-100">
                <td className="px-2 py-1 align-top">{e.row}</td>
                <td className="px-2 py-1 text-red-700">{errorReasons(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatusBadge({ status, kind }: { status: ImportPreviewRow["status"]; kind: Kind }) {
  const t = useTranslations();
  const map = {
    ok: [kind === "appointments" ? "clients.import.badgeNewAppointment" : "clients.import.badgeNew", "bg-green-100 text-green-700"],
    update: ["clients.import.badgeUpdate", "bg-green-100 text-green-700"],
    duplicate: [
      kind === "appointments" ? "clients.import.badgeAlreadyInCalendar" : "clients.import.badgeExists",
      "bg-yellow-100 text-yellow-700",
    ],
    invalid: ["common.error", "bg-red-100 text-red-700"],
    skip: ["clients.import.badgeSkip", "bg-gray-100 text-gray-600"],
  } as const;
  const [labelKey, cls] = map[status] ?? [null, "bg-gray-100"];
  const label = labelKey ? t(labelKey) : status;
  return <span className={`text-xs px-2 py-0.5 rounded ${cls}`}>{label}</span>;
}

function Stepper({ step }: { step: Step }) {
  const t = useTranslations();
  const items: Array<{ key: Step; labelKey: string }> = [
    { key: "download", labelKey: "clients.import.stepperFile" },
    { key: "upload", labelKey: "clients.import.stepperUpload" },
    { key: "preview", labelKey: "clients.import.stepperReview" },
    { key: "done", labelKey: "clients.import.stepperDone" },
  ];
  const currentIdx = items.findIndex((i) => i.key === step);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm text-gray-500">
      {items.map((it, i) => (
        <li key={it.key} className={`flex items-center gap-2 ${i <= currentIdx ? "text-purple-600 font-medium" : ""}`}>
          <span
            className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${
              i <= currentIdx ? "bg-purple-600 text-white" : "bg-gray-200 text-gray-600"
            }`}
          >
            {i + 1}
          </span>
          {t(it.labelKey)}
        </li>
      ))}
    </ol>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color?: "green" | "yellow" | "red" }) {
  const colors: Record<string, string> = {
    green: "bg-green-50 text-green-700 border-green-200",
    yellow: "bg-yellow-50 text-yellow-700 border-yellow-200",
    red: "bg-red-50 text-red-700 border-red-200",
  };
  return (
    <div className={`border rounded-lg p-3 text-center ${color ? colors[color] : "bg-gray-50"}`}>
      <div className="text-2xl font-semibold">{value}</div>
      <div className="text-xs uppercase tracking-wide">{label}</div>
    </div>
  );
}

export default function ImportPage() {
  return (
    <Suspense fallback={null}>
      <ImportPageContent />
    </Suspense>
  );
}
