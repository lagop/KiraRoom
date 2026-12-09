"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ChevronRight, Clock, FileText, QrCode, Scissors, Upload, UserPlus, Users } from "lucide-react";
import { TestBookingForm } from "../_components/onboarding/TestBookingForm";

/**
 * "Más ajustes" (D10). The salon is set up in the dashboard's 3-step overlay
 * (identity, services, team and opening hours); this page used to repeat the
 * services and hours with a second form. It keeps what the overlay does not
 * cover: the test booking (TestBookingForm, also on Compartir and in the
 * wizard's completion card), and links to where everything else is changed.
 * Linked from the checklist.
 */

const LINKS: Array<{ href: string; title: string; desc: string; icon: React.ReactNode }> = [
  {
    href: "/dashboard/services",
    title: "Servicios",
    desc: "Añade, cambia precios y duraciones, o agrupa por categorías.",
    icon: <Scissors className="h-5 w-5" />,
  },
  {
    href: "/dashboard/professionals",
    title: "Equipo",
    desc: "Profesionales, sus horarios y los servicios que hacen.",
    icon: <Users className="h-5 w-5" />,
  },
  {
    href: "/dashboard/settings",
    title: "Horario del salón y reservas",
    desc: "Horario de apertura, antelación para cancelar y cómo se confirman las reservas.",
    icon: <Clock className="h-5 w-5" />,
  },
  {
    href: "/dashboard/settings/fiscal",
    title: "Datos legales y de facturación",
    desc: "Razón social y NIF para las facturas y el aviso legal.",
    icon: <FileText className="h-5 w-5" />,
  },
  {
    href: "/dashboard/clients/import",
    title: "Importar clientas, servicios o citas",
    desc: "Desde la exportación de tu programa anterior (CSV o Excel).",
    icon: <Upload className="h-5 w-5" />,
  },
  {
    href: "/dashboard/compartir",
    title: "Comparte tu página",
    desc: "Tu enlace de reservas, el QR y el código para tu web.",
    icon: <QrCode className="h-5 w-5" />,
  },
];

export default function MoreSettingsPage() {
  const [hasFirstAppointment, setHasFirstAppointment] = useState(false);

  return (
    <div className="p-6 max-w-3xl">
      <header className="mb-6">
        <h1 className="text-2xl font-bold">Más ajustes</h1>
        <p className="text-sm text-slate-600 mt-1">
          Lo básico del salón ya se configura al empezar. Aquí tienes una cita de prueba para ver cómo funciona la
          agenda, y el camino a todo lo demás.
        </p>
      </header>

      <section id="cita-de-prueba" className="bg-white rounded-lg border border-slate-200 p-5 mb-6">
        <div className="flex items-center gap-2 mb-3">
          <UserPlus className="w-5 h-5 text-indigo-600" />
          <h2 className="text-lg font-semibold">Cita de prueba</h2>
          {hasFirstAppointment && <Check className="w-4 h-4 text-emerald-600 ml-auto" />}
        </div>
        <TestBookingForm onLoaded={(d) => setHasFirstAppointment(d.hasFirstAppointment)} />
      </section>

      <section>
        <h2 className="text-lg font-semibold mb-3">Dónde cambiar cada cosa</h2>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LINKS.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className="flex h-full items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 hover:border-indigo-300 hover:bg-indigo-50/40"
              >
                <span className="text-indigo-600">{l.icon}</span>
                <span className="flex-1">
                  <span className="block text-sm font-medium text-slate-900">{l.title}</span>
                  <span className="block text-xs text-slate-500 mt-0.5">{l.desc}</span>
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
