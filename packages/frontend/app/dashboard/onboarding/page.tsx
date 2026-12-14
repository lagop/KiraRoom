"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ChevronRight, Clock, FileText, QrCode, Scissors, Upload, UserPlus, Users } from "lucide-react";
import { TestBookingForm } from "../_components/onboarding/TestBookingForm";
import { useTranslations } from "@/lib/use-translation";

/**
 * "Más ajustes" (D10). The salon is set up in the dashboard's 3-step overlay
 * (identity, services, team and opening hours); this page used to repeat the
 * services and hours with a second form. It keeps what the overlay does not
 * cover: the test booking (TestBookingForm, also on Compartir and in the
 * wizard's completion card), and links to where everything else is changed.
 * Linked from the checklist.
 */

// title and desc are catalogue keys (messages/*.json).
const LINKS: Array<{ href: string; title: string; desc: string; icon: React.ReactNode }> = [
  {
    href: "/dashboard/services",
    title: "onboarding.hub.services",
    desc: "onboarding.hub.servicesDesc",
    icon: <Scissors className="h-5 w-5" />,
  },
  {
    href: "/dashboard/professionals",
    title: "onboarding.hub.team",
    desc: "onboarding.hub.teamDesc",
    icon: <Users className="h-5 w-5" />,
  },
  {
    href: "/dashboard/settings",
    title: "onboarding.hub.hours",
    desc: "onboarding.hub.hoursDesc",
    icon: <Clock className="h-5 w-5" />,
  },
  {
    href: "/dashboard/settings/fiscal",
    title: "onboarding.hub.legal",
    desc: "onboarding.hub.legalDesc",
    icon: <FileText className="h-5 w-5" />,
  },
  {
    href: "/dashboard/clients/import",
    title: "onboarding.hub.import",
    desc: "onboarding.hub.importDesc",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    href: "/dashboard/compartir",
    title: "onboarding.hub.share",
    desc: "onboarding.hub.shareDesc",
    icon: <QrCode className="h-5 w-5" />,
  },
];

export default function MoreSettingsPage() {
  const t = useTranslations();
  const [hasFirstAppointment, setHasFirstAppointment] = useState(false);

  return (
    <div className="p-6 max-w-3xl">
      <header className="mb-6">
        <h1 className="text-2xl font-bold">{t("onboarding.hub.title")}</h1>
        <p className="text-sm text-slate-600 mt-1">
          {t("onboarding.hub.intro")}
        </p>
      </header>

      <section id="cita-de-prueba" className="bg-white rounded-lg border border-slate-200 p-5 mb-6">
        <div className="flex items-center gap-2 mb-3">
          <UserPlus className="w-5 h-5 text-indigo-600" />
          <h2 className="text-lg font-semibold">{t("onboarding.hub.testBooking")}</h2>
          {hasFirstAppointment && <Check className="w-4 h-4 text-emerald-600 ml-auto" />}
        </div>
        <TestBookingForm onLoaded={(d) => setHasFirstAppointment(d.hasFirstAppointment)} />
      </section>

      <section>
        <h2 className="text-lg font-semibold mb-3">{t("onboarding.hub.whereToChange")}</h2>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LINKS.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className="flex h-full items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 hover:border-indigo-300 hover:bg-indigo-50/40"
              >
                <span className="text-indigo-600">{l.icon}</span>
                <span className="flex-1">
                  <span className="block text-sm font-medium text-slate-900">{t(l.title)}</span>
                  <span className="block text-xs text-slate-500 mt-0.5">{t(l.desc)}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400 mt-0.5" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
