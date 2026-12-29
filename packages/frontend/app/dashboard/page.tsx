"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Calendar,
  Clock,
  DollarSign,
  Gauge,
  Plus,
  TrendingUp,
  UserCheck,
  Users,
} from "lucide-react";
import apiClient, { type SalonLocation } from "@/lib/api";
import { useTranslations } from "@/lib/use-translation";
import { useSalonMoney } from "@/lib/salon-money";
import { formatNumber, type MoneyFormat } from "@/lib/money-format";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { formatCents, formatRate } from "@/lib/analytics-format";
import { AGENDA_FOCUS_HREF, countKey, remainingToday } from "@/lib/home-dashboard";
import { DeltaStatCard } from "./components/dashboard/delta-stat-card";
import { PendingConfirmationsWidget } from "./components/dashboard/pending-confirmations-widget";
import { PendingPaymentsWidget } from "./components/dashboard/pending-payments-widget";
import { ProfessionalAgenda } from "./components/dashboard/professional-agenda";
import { RevenueSparkline } from "./components/dashboard/revenue-sparkline";
import { StatusDonut } from "./components/dashboard/status-donut";
import { TodayTimeline } from "./components/dashboard/today-timeline";
import { UnreadNotificationsBadge } from "./components/dashboard/unread-notifications-badge";
import { useDashboardData } from "./components/dashboard/use-dashboard-data";
import { LocationSelector } from "./analytics/components/Toolbar";
import { InlineSpinner } from "./analytics/components/ui";
import { IssuerDataBanner } from "@/components/invoices/issuer-data-banner";
import { TerritoryTaxNotice } from "@/components/invoices/territory-tax-notice";
import { ContactEmailNotice } from "@/components/onboarding/ContactEmailNotice";
import { OnboardingRestoreLink } from "./_components/onboarding/OnboardingChecklist";
import { FirstStepsCard } from "./components/dashboard/first-steps-card";

export default function DashboardPage() {
  const t = useTranslations();
  const money = useSalonMoney();
  // Empresa (D24): the whole salon (null) or one of its locations, as in Analítica.
  const [locationId, setLocationId] = useState<string | null>(null);
  const { data, loading, refreshing, error, partialFailures, salonFigures, refresh } = useDashboardData(locationId);
  const consolidated = useFeatureAccess("consolidated_reports");
  const multiLocation = consolidated.enabled && salonFigures;
  const [locations, setLocations] = useState<SalonLocation[]>([]);
  useEffect(() => {
    if (!multiLocation) return;
    let live = true;
    apiClient
      .getLocations()
      .then((rows) => live && setLocations(rows ?? []))
      .catch((err) => console.error("Dashboard: locations failed to load:", err));
    return () => {
      live = false;
    };
  }, [multiLocation]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="animate-spin w-12 h-12 border-4 border-purple-500 border-t-transparent rounded-full" />
        <span className="ml-4 text-gray-600">{t("common.loading")}</span>
      </div>
    );
  }

  if (error !== null) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="bg-red-50 border border-red-200 rounded-lg p-6 text-center max-w-md">
          <AlertCircle className="w-10 h-10 text-red-500 mx-auto mb-2" />
          <h2 className="text-lg font-semibold text-red-800 mb-2">
            {t("dashboard.error_loading")}
          </h2>
          <p className="text-red-600 mb-4">{error || t("dashboard.loadError")}</p>
          <button
            onClick={() => refresh()}
            className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
          >
            {t("dashboard.retry")}
          </button>
        </div>
      </div>
    );
  }

  // A professional's figures are their own (the API scopes them): the cards say so.
  const own = !salonFigures;
  // With a location chosen, the figures that have no location say they are the salon's.
  const byLocation = !!data.location;
  const wholeSalon = (line: string) => (byLocation ? `${line} · ${t("dashboard.whole_salon")}` : line);
  const toConfirm = data.pendingConfirmations.total;
  const toCharge = data.pendingPayments.total;
  const pendingParts = [
    toConfirm > 0 ? t(countKey("dashboard.banner_to_confirm", toConfirm), { count: toConfirm }) : null,
    toCharge > 0 ? t(countKey("dashboard.banner_to_charge", toCharge), { count: toCharge }) : null,
  ].filter((p): p is string => p !== null);

  // What is left of today, by the salon's clock.
  const upcoming = remainingToday(data.todayAppointments, data.now);
  const sameDaysLastMonth = t("dashboard.vs_same_days_last_month");
  const noPrevious = t("analytics.no_previous_data");
  const hint = (title: string, text: string) => ({
    label: t("analytics.what_counts", { metric: title }),
    text,
  });
  const revenueTitle = t("dashboard.revenue_with_till_month");
  const paymentsTitle = own ? t("dashboard.my_today_payments") : t("dashboard.today_payments");
  const occupancyTitle = t("dashboard.occupancy_today");
  const occupancy = data.occupancy;

  return (
    <>
      {partialFailures.length > 0 && (
        <div className="mb-4 flex items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-800">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5 shrink-0" />
            {t("dashboard.partial_load_warning")}
          </span>
          <button
            onClick={() => refresh()}
            className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-sm text-white hover:bg-amber-700"
          >
            {t("dashboard.retry")}
          </button>
        </div>
      )}
    <div className="space-y-6">
      {/* No NIF, razón social or address for the invoices: owner and admins only.
          During the trial, not here until the first invoice (the checklist's
          «Datos legales» covers it; Facturas and the till still warn). */}
      <IssuerDataBanner home={{ inTrial: consolidated.inTrial }} />
      {/* No contact email for the web and the aviso legal (D15): owner and admins only. */}
      <ContactEmailNotice />
      {/* In the Canaries, Ceuta or Melilla but invoicing with another tax. */}
      <TerritoryTaxNotice />
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {t("dashboard.overview")}
          </h1>
          <p className="text-gray-500 mt-1 flex items-center gap-2">
            {data.location ? t("dashboard.location_line", { name: data.location.name }) : t("dashboard.welcome_back")}
            {refreshing && <InlineSpinner label={t("analytics.updating")} />}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <UnreadNotificationsBadge count={data.unreadNotificationsCount} />
          {/* The closed "Optimiza tu salón" list, with steps still pending (owner and admins). */}
          <OnboardingRestoreLink enabled={!!salonFigures} />
          {multiLocation && (
            <LocationSelector t={t} locations={locations} value={locationId} onChange={setLocationId} />
          )}
          <button
            onClick={() => refresh()}
            className="inline-flex items-center px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
          >
            {t("dashboard.refresh")}
          </button>
        </div>
      </div>

      {/* A new salon's first three steps (owner and admins; lib/first-steps.ts). */}
      <FirstStepsCard />

      {/* Action banner when there's pending work (the true totals, not the five shown) */}
      {pendingParts.length > 0 && (
        <div className="bg-gradient-to-r from-amber-50 to-red-50 border border-amber-200 rounded-xl p-4 flex items-center gap-3">
          <div className="p-2 bg-white rounded-lg">
            <AlertCircle className="w-5 h-5 text-amber-600" />
          </div>
          <p className="text-sm text-gray-700">
            {pendingParts.length === 2
              ? t("dashboard.pending_banner", { confirmations: pendingParts[0], payments: pendingParts[1] })
              : t("dashboard.pending_banner_single", { item: pendingParts[0] })}
          </p>
        </div>
      )}

      {/* Visits of earlier days nobody closed: no commission nor invoice until they are. */}
      {data.pastUnclosed > 0 && (
        <div
          data-test="past-unclosed"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <p className="min-w-0 flex-1">
            <strong>{t(countKey("dashboard.past_unclosed", data.pastUnclosed), { count: data.pastUnclosed })}</strong>{" "}
            {t("dashboard.past_unclosed_hint")}
          </p>
          <Link href={AGENDA_FOCUS_HREF.unclosed} className="shrink-0 font-medium underline hover:no-underline">
            {t("dashboard.past_unclosed_link")}
          </Link>
        </div>
      )}

      {/* Primary KPI row (owner and admins): Analítica's figures, its names and its help texts */}
      {salonFigures && (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {/* D23: appointments and the till together, as Analítica's "Ingresos + caja"
            (no comparison there either: the till has no previous-period figure). */}
        <DeltaStatCard
          title={revenueTitle}
          value={formatCents(data.stats.totalRevenueWithTill, money)}
          icon={DollarSign}
          hint={hint(revenueTitle, t("analytics.revenue_with_till_hint"))}
          changeLabel={t("analytics.revenue_with_till_detail", {
            appointments: formatCents(data.stats.totalRevenue, money),
            till: formatCents(data.tillSales.totalCents, money),
          })}
          iconClassName="bg-emerald-50 text-emerald-600"
        />
        <DeltaStatCard
          title={t("analytics.total_appointments")}
          value={data.stats.totalAppointments}
          icon={Calendar}
          hint={hint(t("analytics.total_appointments"), t("analytics.appointments_hint"))}
          changePercent={data.stats.appointmentsChange}
          changeLabel={sameDaysLastMonth}
          noDeltaLabel={noPrevious}
          iconClassName="bg-indigo-50 text-indigo-600"
        />
        <DeltaStatCard
          title={t("analytics.new_clients")}
          value={data.stats.newClients}
          icon={UserCheck}
          hint={hint(t("analytics.new_clients"), t("analytics.new_clients_hint"))}
          changePercent={data.stats.clientsChange}
          changeLabel={sameDaysLastMonth}
          noDeltaLabel={noPrevious}
          iconClassName="bg-violet-50 text-violet-600"
        />
        <DeltaStatCard
          title={t("analytics.avg_order_value")}
          value={formatCents(data.stats.avgOrderValue, money)}
          icon={TrendingUp}
          hint={hint(t("analytics.avg_order_value"), t("analytics.avg_ticket_hint"))}
          changePercent={data.stats.orderValueChange}
          changeLabel={sameDaysLastMonth}
          noDeltaLabel={noPrevious}
          iconClassName="bg-amber-50 text-amber-600"
        />
      </div>
      )}

      {/* Secondary KPI row */}
      <div
        className={`grid grid-cols-1 md:grid-cols-2 gap-6 ${salonFigures ? "lg:grid-cols-3 2xl:grid-cols-5" : "lg:grid-cols-3"}`}
      >
        <DeltaStatCard
          title={paymentsTitle}
          value={formatCents(data.todayPaymentsTotal, money)}
          icon={DollarSign}
          hint={hint(paymentsTitle, t("dashboard.today_payments_hint"))}
          changeLabel={wholeSalon(
            [
              t(countKey("dashboard.payments_count", data.todayPaymentsCount), { count: data.todayPaymentsCount }),
              data.todayGiftCardCents > 0
                ? t("dashboard.today_gift_cards", { amount: formatCents(data.todayGiftCardCents, money) })
                : null,
            ]
              .filter(Boolean)
              .join(" · "),
          )}
          iconClassName="bg-emerald-50 text-emerald-600"
        />
        <DeltaStatCard
          title={t("dashboard.to_confirm_title")}
          value={toConfirm}
          icon={Clock}
          changeLabel={t("dashboard.to_confirm_sub")}
          iconClassName="bg-amber-50 text-amber-600"
        />
        <DeltaStatCard
          title={own ? t("dashboard.my_clients") : t("dashboard.active_clients")}
          value={data.totalClients}
          icon={Users}
          changeLabel={wholeSalon(own ? t("dashboard.my_clients_sub") : t("dashboard.active_clients_sub"))}
          iconClassName="bg-violet-50 text-violet-600"
        />
        {/* The team and the occupancy are the managers' (salon figures). */}
        {salonFigures && (
          <DeltaStatCard
            title={t("dashboard.active_professionals")}
            value={data.professionals.length}
            icon={Users}
            changeLabel={t("dashboard.active_professionals_sub")}
            iconClassName="bg-sky-50 text-sky-600"
          />
        )}
        {salonFigures && (
          <DeltaStatCard
            title={occupancyTitle}
            value={formatRate(occupancy?.rate, money)}
            icon={Gauge}
            hint={hint(occupancyTitle, t("analytics.occupancy_hint"))}
            changeLabel={
              occupancy && occupancy.rate === null
                ? t("analytics.occupancy_no_schedule")
                : t("dashboard.occupancy_today_sub", {
                    booked: formatHours(occupancy?.bookedMinutes ?? 0, money),
                    available: formatHours(occupancy?.availableMinutes ?? 0, money),
                  })
            }
            iconClassName="bg-teal-50 text-teal-600"
          />
        )}
      </div>

      {/* Charts row: revenue sparkline + status breakdown (owner and admins) */}
      {salonFigures && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-gray-200 p-6 lg:col-span-2">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h2 className="text-base font-semibold text-gray-900">
                {t("dashboard.revenue_trend")}
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {t(data.dailyMetrics.length === 1 ? "dashboard.revenue_trend_sub_one" : "dashboard.revenue_trend_sub", {
                  days: data.dailyMetrics.length,
                  total: formatCents(data.dailyMetrics.reduce((sum, d) => sum + (d.revenue || 0), 0), money),
                })}
              </p>
            </div>
            <TrendingUp className="w-5 h-5 text-violet-400" />
          </div>
          <RevenueSparkline data={data.dailyMetrics} height={84} />
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-6">
          <h2 className="text-base font-semibold text-gray-900 mb-4">
            {t("dashboard.status_last_14_days")}
          </h2>
          <StatusDonut data={data.statusByDays} />
        </div>
      </div>
      )}

      {/* Today's schedule + action widgets */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-gray-200 p-6 lg:col-span-1">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-gray-900">
                {t("dashboard.todays_schedule")}
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {upcoming.length === 0
                  ? t("dashboard.left_today_zero")
                  : t(countKey("dashboard.left_today", upcoming.length), { count: upcoming.length })}
              </p>
            </div>
            <Calendar className="w-5 h-5 text-gray-400" />
          </div>
          <TodayTimeline appointments={data.todayAppointments} now={data.now} />
        </div>

        <PendingConfirmationsWidget
          appointments={data.pendingConfirmations.items}
          total={toConfirm}
          className="lg:col-span-1"
        />

        <PendingPaymentsWidget
          appointments={data.pendingPayments.items}
          total={toCharge}
          totalDue={data.pendingPayments.totalDue}
          className="lg:col-span-1"
        />
      </div>

      {/* Today by professional (D30) + Quick actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <ProfessionalAgenda
          professionals={data.professionals}
          appointments={data.todayAppointments}
          now={data.now}
          own={own}
          className="lg:col-span-2"
        />

        <div className="bg-white rounded-xl border border-gray-200 p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">
            {t("dashboard.quick_actions")}
          </h2>
          <div className="grid grid-cols-2 gap-4">
            <Link
              href="/dashboard/appointments?new=true"
              className="flex flex-col items-center p-4 bg-purple-50 rounded-lg hover:bg-purple-100 transition-colors"
            >
              <Calendar className="w-8 h-8 text-purple-600 mb-2" />
              <span className="font-medium text-purple-900 text-center">
                {t("dashboard.new_appointment")}
              </span>
            </Link>
            <Link
              href="/dashboard/clients?new=true"
              className="flex flex-col items-center p-4 bg-green-50 rounded-lg hover:bg-green-100 transition-colors"
            >
              <Users className="w-8 h-8 text-green-600 mb-2" />
              <span className="font-medium text-green-900 text-center">
                {t("dashboard.add_client")}
              </span>
            </Link>
            {/* The team and the catalogue are the managers' (staff are answered 403). */}
            {salonFigures && (
              <Link
                href="/dashboard/professionals?new=true"
                className="flex flex-col items-center p-4 bg-violet-50 rounded-lg hover:bg-violet-100 transition-colors"
              >
                <UserCheck className="w-8 h-8 text-violet-600 mb-2" />
                <span className="font-medium text-violet-900 text-center">
                  {t("dashboard.add_professional")}
                </span>
              </Link>
            )}
            {salonFigures && (
              <Link
                href="/dashboard/services?new=true"
                className="flex flex-col items-center p-4 bg-amber-50 rounded-lg hover:bg-amber-100 transition-colors"
              >
                <Plus className="w-8 h-8 text-amber-600 mb-2" />
                <span className="font-medium text-amber-900 text-center">
                  {t("dashboard.add_service")}
                </span>
              </Link>
            )}
          </div>
        </div>
      </div>
     </div>
    </>
   );
}

/** "6,5 h" for 390 minutes. */
function formatHours(minutes: number, format: MoneyFormat = {}): string {
  return `${formatNumber(minutes / 60, format, { maximumFractionDigits: 1 })} h`;
}
