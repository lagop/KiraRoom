"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarOff, Check, Loader2, X } from "lucide-react";
import apiClient from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/use-toast";
import { useTranslations } from "@/lib/use-translation";
import { ConflictActions } from "@/components/time-off/ConflictActions";
import {
  timeOffKindLabels,
  TIME_OFF_REQUESTS_CHANGED,
  timeOffStatusLabels,
  TIME_OFF_STATUS_STYLES,
  agendaLink,
  approvedToast,
  conflictTitle,
  dateRangeLabel,
  hoursLabel,
  othersAway,
  statusOf,
  type TimeOff,
  type TimeOffConflict,
  type UpcomingTimeOffConflict,
} from "@/lib/time-off";

/** How many clashes a dialog lists before "y N más". */
const LISTED_CONFLICTS = 8;
/** How many answered requests the page recalls. */
const RECENT_ANSWERS = 10;
/** How many appointments inside approved time off the card lists before "y N más". */
const LISTED_UPCOMING = 15;

const errorText = (err: unknown, t: Translate) => (err instanceof Error && err.message ? err.message : t("timeOff.tryAgain"));

const who = (b: Pick<TimeOff, "professionalName">, t: Translate) =>
  b.professionalName?.trim() || t("timeOff.requests.professionalFallback");

type Translate = (key: string, params?: Record<string, any>) => string;

/** What an appointment of the card falls inside: "Vacaciones de Ana Gil (14–16 dic 2026)". */
function reasonOf(c: UpcomingTimeOffConflict, t: Translate): string {
  const dates = dateRangeLabel(c.timeOff.startDate, c.timeOff.endDate, t);
  if (c.timeOff.professionalId === null) {
    return c.timeOff.locationName
      ? t("timeOff.upcoming.closureReasonAt", { location: c.timeOff.locationName, dates })
      : t("timeOff.upcoming.closureReason", { dates });
  }
  return t("timeOff.upcoming.absenceReason", {
    kind: timeOffKindLabels(t)[c.timeOff.kind] ?? "Ausencia",
    name: who(c.timeOff, t),
    dates,
  });
}

/**
 * The time off the professionals asked for, for the owner and managers to
 * approve or reject. Approving shows first the appointments that fall inside
 * it (they are not cancelled: the salon moves them or warns the client) and
 * who else is away those days; rejecting may carry a reason, and approving a
 * note, which the professional reads.
 *
 * Above them, the appointments still booked inside any approved time off or
 * closure ahead, worked out by the server on every visit: they stay in sight
 * until each one is moved or cancelled, not only in the dialog that listed
 * them on approval.
 */
export default function TimeOffRequestsPage() {
  const { toast } = useToast();
  const t = useTranslations();
  const [pending, setPending] = useState<TimeOff[]>([]);
  const [answered, setAnswered] = useState<TimeOff[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingTimeOffConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [approving, setApproving] = useState<{
    request: TimeOff;
    conflicts: TimeOffConflict[];
    others: TimeOff[];
  } | null>(null);
  const [approveNote, setApproveNote] = useState("");
  const [rejecting, setRejecting] = useState<TimeOff | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [open, approved, rejected, clashes] = await Promise.all([
        apiClient.getTimeOffRequests("pending"),
        apiClient.getTimeOffRequests("approved"),
        apiClient.getTimeOffRequests("rejected"),
        // The card is a reminder: the requests still load without it.
        apiClient.getUpcomingTimeOffConflicts().catch((err) => {
          console.error("Failed to load the appointments inside time off:", err);
          return null;
        }),
      ]);
      setPending(open);
      setAnswered(
        [...approved, ...rejected]
          .sort((a, b) => (b.decidedAt ?? "").localeCompare(a.decidedAt ?? ""))
          .slice(0, RECENT_ANSWERS),
      );
      if (clashes) setUpcoming(clashes.appointments);
      setLoadError(false);
    } catch (err) {
      console.error("Failed to load time off requests:", err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = async () => {
    window.dispatchEvent(new Event(TIME_OFF_REQUESTS_CHANGED));
    await load();
  };

  /** The clashes and who else is away first, then the confirmation. */
  const askApprove = async (request: TimeOff) => {
    setBusy(request.id);
    try {
      const [{ conflicts }, away] = await Promise.all([
        apiClient.previewApproveTimeOff(request.id),
        // Who else is away is a help, not a condition: without it the dialog still opens.
        apiClient.getTimeOff(request.startDate, request.endDate).catch(() => [] as TimeOff[]),
      ]);
      setApproveNote("");
      setApproving({ request, conflicts, others: othersAway(away, request) });
    } catch (err) {
      toast({ title: t("timeOff.requests.cannotApprove"), description: errorText(err, t), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const approve = async () => {
    if (!approving) return;
    const { request } = approving;
    setBusy(request.id);
    try {
      const { conflicts } = await apiClient.approveTimeOff(request.id, approveNote.trim() || null);
      toast(approvedToast(request.professionalName, conflicts.length, t));
      setApproving(null);
      setApproveNote("");
      await changed();
    } catch (err) {
      toast({ title: t("timeOff.requests.notApproved"), description: errorText(err, t), variant: "destructive" });
      setApproving(null);
      await load();
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    setBusy(rejecting.id);
    try {
      await apiClient.rejectTimeOff(rejecting.id, reason.trim() || null);
      toast({ title: t("timeOff.requests.rejected"), description: t("timeOff.requesterNotified", { name: who(rejecting, t) }) });
      setRejecting(null);
      setReason("");
      await changed();
    } catch (err) {
      toast({ title: t("timeOff.requests.notRejected"), description: errorText(err, t), variant: "destructive" });
      setRejecting(null);
      await load();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{t("nav.time_off_requests")}</h1>
        <p className="text-gray-500 mt-1">
          {t("timeOff.requests.intro")}
        </p>
      </div>

      {upcoming.length > 0 && (
        <section
          role="status"
          data-test="time-off-upcoming-conflicts"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="font-medium">
                {upcoming.length === 1
                  ? t("timeOff.upcoming.titleOne")
                  : t("timeOff.upcoming.titleMany", { count: upcoming.length })}
              </p>
              <p>{t("timeOff.upcoming.help")}</p>
              <ConflictActions
                conflicts={upcoming}
                limit={LISTED_UPCOMING}
                onChanged={() => void load()}
                extra={(c) => <span className="text-amber-800"> · {reasonOf(c as UpcomingTimeOffConflict, t)}</span>}
              />
              <Link href={agendaLink(upcoming[0].date)} className="inline-block font-medium underline">
                {t("timeOff.upcoming.goToAgenda")}
              </Link>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-gray-200 bg-white p-6 space-y-4">
        <h2 className="text-lg font-semibold text-gray-900">{t("timeOff.requests.pending")}</h2>
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("timeOff.loading")}
          </div>
        ) : loadError ? (
          <p role="alert" className="text-sm text-red-600">
            {t("timeOff.loadFailed")}{" "}
            <button type="button" onClick={() => void load()} className="font-medium underline">
              {t("common.retry")}
            </button>
          </p>
        ) : pending.length === 0 ? (
          <p className="text-sm text-gray-500">{t("timeOff.requests.nonePending")}</p>
        ) : (
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200" data-test="time-off-requests">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-3 p-3">
                <CalendarOff className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">
                    {who(r, t)} · {timeOffKindLabels(t)[r.kind]}
                    <span className="font-normal text-gray-600"> · {dateRangeLabel(r.startDate, r.endDate, t)}</span>
                  </p>
                  <p className="text-sm text-gray-500">
                    {hoursLabel(r, t)}
                    {r.note ? ` · ${r.note}` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void askApprove(r)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy === r.id && !rejecting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    )}
                    {t("timeOff.requests.approve")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReason("");
                      setRejecting(r);
                    }}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    {t("timeOff.requests.reject")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {answered.length > 0 && (
        <section className="rounded-xl border border-gray-200 bg-white p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-900">{t("timeOff.requests.answered")}</h2>
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {answered.map((r) => (
              <li key={r.id} className="flex items-start gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">
                    {who(r, t)} · {timeOffKindLabels(t)[r.kind]}
                    <span className="font-normal text-gray-600"> · {dateRangeLabel(r.startDate, r.endDate, t)}</span>
                    <span
                      className={`ml-2 inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TIME_OFF_STATUS_STYLES[statusOf(r)]}`}
                    >
                      {timeOffStatusLabels(t)[statusOf(r)]}
                    </span>
                  </p>
                  <p className="text-sm text-gray-500">
                    {hoursLabel(r, t)}
                    {r.decisionNote ? ` · ${r.decisionNote}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">
            {t("timeOff.requests.answeredHint")}
          </p>
        </section>
      )}

      <ConfirmDialog
        open={!!approving}
        title={
          approving
            ? approving.conflicts.length
              ? conflictTitle(approving.conflicts.length, "ausencia", t)
              : t("timeOff.requests.approveTitle", { name: who(approving.request, t) })
            : ""
        }
        description={
          approving && (
            <div className="space-y-2">
              <p>
                {timeOffKindLabels(t)[approving.request.kind]} ·{" "}
                {dateRangeLabel(approving.request.startDate, approving.request.endDate, t)} · {hoursLabel(approving.request, t)}
              </p>
              {approving.conflicts.length > 0 ? (
                <>
                  <ConflictActions
                    conflicts={approving.conflicts}
                    limit={LISTED_CONFLICTS}
                    onChanged={() => void load()}
                  />
                  <p>{t("timeOff.actions.approveHelp")}</p>
                </>
              ) : (
                <p>{t("timeOff.requests.noConflicts")}</p>
              )}
              {approving.others.length > 0 && (
                <div data-test="time-off-others-away">
                  <p className="font-medium">{t("timeOff.othersAway")}</p>
                  <ul className="max-h-40 space-y-1 overflow-y-auto">
                    {approving.others.map((b) => (
                      <li key={b.id}>
                        {who(b, t)} · {timeOffKindLabels(t)[b.kind]} · {dateRangeLabel(b.startDate, b.endDate, t)} ·{" "}
                        {hoursLabel(b, t)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <label className="block text-sm">
                <span className="mb-1 block text-gray-700">
                  {t("timeOff.approveNoteLabel", { name: who(approving.request, t) })}
                </span>
                <textarea
                  value={approveNote}
                  maxLength={200}
                  rows={2}
                  onChange={(e) => setApproveNote(e.target.value)}
                  placeholder={t("timeOff.approveNotePlaceholder")}
                  className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                />
              </label>
            </div>
          )
        }
        confirmLabel={approving?.conflicts.length ? t("timeOff.requests.approveAnyway") : t("timeOff.requests.approve")}
        cancelLabel={t("common.cancel")}
        loading={!!approving && busy === approving.request.id}
        onCancel={() => setApproving(null)}
        onConfirm={() => void approve()}
      />

      <ConfirmDialog
        open={!!rejecting}
        title={rejecting ? t("timeOff.requests.rejectTitle", { name: who(rejecting, t) }) : ""}
        description={
          rejecting && (
            <div className="space-y-2">
              <p>
                {timeOffKindLabels(t)[rejecting.kind]} · {dateRangeLabel(rejecting.startDate, rejecting.endDate, t)} ·{" "}
                {hoursLabel(rejecting, t)}
              </p>
              <label className="block text-sm">
                <span className="mb-1 block text-gray-700">{t("timeOff.requests.reasonLabel")}</span>
                <textarea
                  value={reason}
                  maxLength={200}
                  rows={2}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t("timeOff.requests.reasonPlaceholder")}
                  className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                />
              </label>
            </div>
          )
        }
        confirmLabel={t("timeOff.requests.reject")}
        destructive
        loading={!!rejecting && busy === rejecting.id}
        onCancel={() => setRejecting(null)}
        onConfirm={() => void reject()}
      />
    </div>
  );
}
