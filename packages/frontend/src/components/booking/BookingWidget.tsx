"use client";

import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Calendar, Clock, User, CheckCircle } from "lucide-react";
// A demo (the landing page's "Ver demo de reservas"): example times, never
// the API, and nothing is booked (lib/demo-booking.ts).
import { demoSlots } from "@/lib/demo-booking";
import { localDateString, parseDateOnly } from "@/lib/public-booking";
import { useTranslations, useTenantTranslations } from "@/lib/use-translation";
import { RichText, bold } from "@/components/rich-text";
import { currencySymbol, formatNumber, moneyFormatOf } from "@/lib/money-format";
import { dateLocaleOf } from "@/lib/date-format";

// Types for the widget
interface Salon {
  id: string;
  name: string;
  description?: string;
  address?: string;
  phone?: string;
  email?: string;
  isActive: boolean;
}

interface Service {
  id: string;
  name: string;
  description?: string;
  duration: number;
  price: number;
  currency: string;
  category: string;
  isActive: boolean;
}

interface Professional {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  specialties: string[];
  isActive: boolean;
}

interface Appointment {
  id: string;
  salonId: string;
  clientId: string;
  serviceId: string;
  professionalId: string;
  date: string;
  time: string;
  duration: number;
  price: number;
  status: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

interface ClientData {
  name: string;
  email: string;
  phone: string;
  language: "es" | "en";
}

interface BookingWidgetProps {
  salon: Salon;
  services: Service[];
  professionals: Professional[];
  className?: string;
  theme?: "light" | "dark";
  language?: "es" | "en";
  onBookingComplete: (appointment: Appointment) => void;
}

export const BookingWidget: React.FC<BookingWidgetProps> = ({
  salon,
  services,
  professionals,
  className = "",
  theme = "light",
  language = "es",
  onBookingComplete,
}) => {
  const [step, setStep] = useState<
    "service" | "professional" | "datetime" | "client" | "confirmation"
  >("service");
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [selectedProfessional, setSelectedProfessional] =
    useState<Professional | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedTime, setSelectedTime] = useState<string>("");
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  const [clientData, setClientData] = useState<Partial<ClientData>>({
    name: "",
    email: "",
    phone: "",
    language: language,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [bookingComplete, setBookingComplete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const t = useTranslations();
  // The demo data carries no country: the default country's order, in the widget's language.
  const dateLocale = dateLocaleOf({ language });
  // The service's currency in its default locale: "35€" for a Spanish salon, as it always read.
  // The demo data carries no country. bookingDemo.price keeps its own "€" (catalogue sentence).
  const moneyOf = (s: Service) => moneyFormatOf({ currency: s.currency });

  // The next 30 days but Sundays, in the visitor's calendar.
  const getAvailableDates = (): string[] => {
    const dates: string[] = [];
    const today = new Date();

    for (let i = 1; i <= 30; i++) {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      if (date.getDay() !== 0) {
        dates.push(localDateString(date));
      }
    }

    return dates;
  };
  // "2026-11-10" as that local day (new Date("2026-11-10") is UTC midnight).
  const localDay = (date: string) => parseDateOnly(date) ?? new Date(date);

  // Example times. The demo's salon and team are invented, so the real
  // availability endpoint refused them (400) and the demo never showed one.
  useEffect(() => {
    if (selectedDate && selectedProfessional) {
      setAvailableSlots(demoSlots(selectedDate));
    }
  }, [selectedDate, selectedProfessional]);

  const handleServiceSelect = (serviceId: string) => {
    const service = services.find((s) => s.id === serviceId);
    if (service) {
      setSelectedService(service);
      setStep("professional");
    }
  };

  const handleProfessionalSelect = (professionalId: string) => {
    const professional = professionals.find((p) => p.id === professionalId);
    if (professional) {
      setSelectedProfessional(professional);
      setStep("datetime");
    }
  };

  const handleDateSelect = (date: string) => {
    setSelectedDate(date);
    setSelectedTime("");
  };

  const handleTimeSelect = (time: string) => {
    setSelectedTime(time);
    setStep("client");
  };

  const handleClientInfoChange = (field: keyof ClientData, value: string) => {
    setClientData((prev) => ({ ...prev, [field]: value }));
  };

  const validateStep = (currentStep: string): boolean => {
    switch (currentStep) {
      case "service":
        return !!selectedService;
      case "professional":
        return !!selectedProfessional;
      case "datetime":
        return !!selectedDate && !!selectedTime;
      case "client":
        // Phone required, email optional: as in every online booking.
        return !!(clientData.name && clientData.phone);
      default:
        return true;
    }
  };

  const getValidationErrorMessage = (stepName: string): string => {
    switch (stepName) {
      case "service":
        return t("bookingPublic.select_service");
      case "professional":
        return t("bookingPublic.step_2");
      case "datetime":
        if (!selectedDate) return t("bookingPublic.step_3");
        if (!selectedTime) return t("bookingPublic.select_time");
        break;
      case "client":
        return t("common.required");
      default:
        return "";
    }
    return "";
  };

  const handleNext = () => {
    if (!validateStep(step)) {
      setError(getValidationErrorMessage(step));
      return;
    }

    switch (step) {
      case "service":
        setStep("professional");
        break;
      case "professional":
        setStep("datetime");
        break;
      case "datetime":
        setStep("client");
        break;
      case "client":
        handleBooking();
        break;
    }
  };

  const handleBooking = async () => {
    setIsLoading(true);

    try {
      // A demo: nothing is sent anywhere, and the confirmation says so.
      const appointment: Appointment = {
        id: `apt-${Date.now()}`,
        salonId: salon.id,
        clientId: `client-${Date.now()}`,
        serviceId: selectedService!.id,
        professionalId: selectedProfessional!.id,
        date: selectedDate,
        time: selectedTime,
        duration: selectedService!.duration,
        price: selectedService!.price,
        status: "confirmed",
        notes: "",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      setBookingComplete(true);
      onBookingComplete(appointment);
    } catch (error) {
      setError(t("bookingDemo.bookingFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  const resetBooking = () => {
    setStep("service");
    setSelectedService(null);
    setSelectedProfessional(null);
    setSelectedDate("");
    setSelectedTime("");
    setClientData({
      name: "",
      email: "",
      phone: "",
      language: language,
    });
    setBookingComplete(false);
  };

  const renderServiceStep = () => (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">{t("bookingPublic.step_1")}</h3>
      <div className="grid gap-3">
        {services.map((service) => (
          <Card
            key={service.id}
            className={`cursor-pointer transition-colors hover:bg-gray-50 ${selectedService?.id === service.id ? "ring-2 ring-blue-500" : ""}`}
            onClick={() => handleServiceSelect(service.id)}
          >
            <CardContent className="p-4">
              <div className="flex justify-between items-start">
                <div>
                  <h4 className="font-medium">{service.name}</h4>
                  <p className="text-sm text-gray-600">{service.description}</p>
                  <div className="flex items-center gap-4 mt-2 text-sm text-gray-500">
                    <span className="flex items-center gap-1">
                      <Clock className="w-4 h-4" />
                      {service.duration} min
                    </span>
                    <span>
                      {formatNumber(service.price, moneyOf(service))}
                      {currencySymbol(moneyOf(service))}
                    </span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );

  const getProfessionalName = (professional: Professional) => {
    return `${professional.firstName} ${professional.lastName}`;
  };

  const renderProfessionalStep = () => (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">
        {t("bookingPublic.step_2")}
      </h3>
      <div className="grid gap-3">
        {professionals.map((professional) => (
          <Card
            key={professional.id}
            className={`cursor-pointer transition-colors hover:bg-gray-50 ${selectedProfessional?.id === professional.id ? "ring-2 ring-blue-500" : ""}`}
            onClick={() => handleProfessionalSelect(professional.id)}
          >
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-gray-200 rounded-full flex items-center justify-center">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-medium">
                    {getProfessionalName(professional)}
                  </h4>
                  <p className="text-sm text-gray-600">
                    {professional.specialties.join(", ")}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );

  const renderDateTimeStep = () => (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold mb-4">
          {t("bookingPublic.step_3")}
        </h3>
        <div className="grid grid-cols-3 gap-2">
          {getAvailableDates()
            .slice(0, 9)
            .map((date) => (
              <Button
                key={date}
                variant={selectedDate === date ? "default" : "outline"}
                onClick={() => handleDateSelect(date)}
                className="p-2 h-auto flex flex-col"
              >
                <span className="text-xs">
                  {localDay(date).toLocaleDateString(
                    dateLocale,
                    { weekday: "short" },
                  )}
                </span>
                <span className="font-medium">
                  {localDay(date).toLocaleDateString(
                    dateLocale,
                    { day: "numeric" },
                  )}
                </span>
              </Button>
            ))}
        </div>
      </div>

      {selectedDate && (
        <div>
          <h3 className="text-lg font-semibold mb-4">
            {t("bookingPublic.select_time")}
          </h3>
          {availableSlots.length > 0 ? (
            <div className="grid grid-cols-4 gap-2">
              {availableSlots.map((time) => (
                <Button
                  key={time}
                  variant={selectedTime === time ? "default" : "outline"}
                  onClick={() => handleTimeSelect(time)}
                  className="p-2"
                >
                  {time}
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-gray-500 text-center py-4">
              {t("bookingPublic.no_slots")}
            </p>
          )}
        </div>
      )}
    </div>
  );

  const renderClientStep = () => (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">{t("bookingPublic.personal_info")}</h3>
      <div className="space-y-4">
        <div>
          <div className="text-sm font-medium mb-1">{t("bookingPublic.full_name")}</div>
          <Input
            id="name"
            value={clientData.name || ""}
            onChange={(e) => handleClientInfoChange("name", e.target.value)}
            placeholder={t("bookingDemo.namePlaceholder")}
          />
        </div>
        <div>
          <div className="text-sm font-medium mb-1">{t("bookingPublic.email")}</div>
          <Input
            id="email"
            type="email"
            value={clientData.email || ""}
            onChange={(e) => handleClientInfoChange("email", e.target.value)}
            placeholder={t("bookingDemo.emailPlaceholder")}
          />
        </div>
        <div>
          <div className="text-sm font-medium mb-1">{t("bookingPublic.phone")}</div>
          <Input
            id="phone"
            value={clientData.phone || ""}
            onChange={(e) => handleClientInfoChange("phone", e.target.value)}
            placeholder="+34 600 000 000"
          />
        </div>
      </div>

      <div className="mt-6 p-4 bg-gray-50 rounded-lg">
        <h4 className="font-medium mb-2">{t("bookingDemo.summary")}</h4>
        <div className="space-y-1 text-sm">
          <p>
            <strong>{t("bookingDemo.service")}</strong> {selectedService?.name}
          </p>
          <p>
            <strong>{t("bookingDemo.professional")}</strong>{" "}
            {selectedProfessional
              ? getProfessionalName(selectedProfessional)
              : ""}
          </p>
          <p>
            <strong>{t("bookingDemo.date")}</strong>{" "}
            {selectedDate
              ? localDay(selectedDate).toLocaleDateString(
                  dateLocale,
                )
              : ""}
          </p>
          <p>
            <strong>{t("bookingDemo.time")}</strong> {selectedTime}
          </p>
          <p>
            <RichText
              text={t("bookingDemo.duration")}
              params={{ minutes: selectedService?.duration ?? "" }}
              marks={bold}
            />
          </p>
          <p>
            <RichText text={t("bookingDemo.price")} params={{ price: selectedService ? formatNumber(selectedService.price, moneyOf(selectedService)) : "" }} marks={bold} />
          </p>
        </div>
      </div>
    </div>
  );

  const renderConfirmationStep = () => (
    <div className="text-center space-y-4">
      <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto">
        <CheckCircle className="w-8 h-8 text-green-600" />
      </div>
      <div>
        <h3 className="text-lg font-semibold">{t("bookingPublic.booking_confirmed")}</h3>
        <p className="text-gray-600" data-test="demo-booking-done">
          {t("bookingDemo.doneNote")}
        </p>
      </div>
      <div className="mt-6 p-4 bg-gray-50 rounded-lg text-left">
        <h4 className="font-medium mb-2">{t("bookingDemo.details")}</h4>
        <div className="space-y-1 text-sm">
          <p>
            <strong>{t("bookingDemo.service")}</strong> {selectedService?.name}
          </p>
          <p>
            <strong>{t("bookingDemo.professional")}</strong>{" "}
            {selectedProfessional
              ? getProfessionalName(selectedProfessional)
              : ""}
          </p>
          <p>
            <strong>{t("bookingDemo.date")}</strong>{" "}
            {selectedDate
              ? localDay(selectedDate).toLocaleDateString(
                  dateLocale,
                )
              : ""}
          </p>
          <p>
            <strong>{t("bookingDemo.time")}</strong> {selectedTime}
          </p>
          <p>
            <strong>{t("bookingDemo.client")}</strong> {clientData.name}
          </p>
        </div>
      </div>
      <Button onClick={resetBooking} className="w-full">
        {t("bookingDemo.newBooking")}
      </Button>
    </div>
  );

  return (
    <div
      className={`max-w-md mx-auto bg-white rounded-lg shadow-lg overflow-hidden ${className}`}
    >
      <div className="bg-gradient-to-r from-pink-500 to-purple-600 text-white p-6">
        <h2 className="text-xl font-bold">{salon.name}</h2>
        <p className="text-pink-100">{t("bookingPublic.title")}</p>
      </div>
      <p role="note" className="bg-amber-50 border-b border-amber-200 px-6 py-2 text-xs text-amber-800">
        {t("bookingDemo.banner")}
      </p>

      <Card className="border-0 rounded-none">
        <CardContent className="p-6">
          {!bookingComplete ? (
            <>
              {/* Progress indicator */}
              <div className="flex items-center justify-between mb-6">
                {["service", "professional", "datetime", "client"].map(
                  (stepName, index) => (
                    <div key={stepName} className="flex items-center">
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                          step === stepName
                            ? "bg-blue-500 text-white"
                            : [
                                  "service",
                                  "professional",
                                  "datetime",
                                  "client",
                                ].indexOf(step) > index
                              ? "bg-green-500 text-white"
                              : "bg-gray-200 text-gray-600"
                        }`}
                      >
                        {[
                          "service",
                          "professional",
                          "datetime",
                          "client",
                        ].indexOf(step) > index
                          ? "✓"
                          : index + 1}
                      </div>
                      {index < 3 && (
                        <div
                          className={`w-8 h-1 mx-2 ${
                            [
                              "service",
                              "professional",
                              "datetime",
                              "client",
                            ].indexOf(step) > index
                              ? "bg-green-500"
                              : "bg-gray-200"
                          }`}
                        />
                      )}
                    </div>
                  ),
                )}
              </div>

              {/* Step content */}
              {error && (
                <div className="mb-4 p-3 bg-red-100 text-red-700 rounded-lg text-sm">
                  {error}
                </div>
              )}

              {step === "service" && renderServiceStep()}
              {step === "professional" && renderProfessionalStep()}
              {step === "datetime" && renderDateTimeStep()}
              {step === "client" && renderClientStep()}

              {/* Navigation buttons */}
              <div className="flex justify-between mt-6">
                <Button
                  variant="outline"
                  onClick={() => {
                    switch (step) {
                      case "professional":
                        setStep("service");
                        break;
                      case "datetime":
                        setStep("professional");
                        break;
                      case "client":
                        setStep("datetime");
                        break;
                    }
                  }}
                  disabled={step === "service"}
                >
                  {t("common.back")}
                </Button>

                <Button
                  onClick={handleNext}
                  disabled={isLoading || !validateStep(step)}
                >
                  {isLoading
                    ? t("common.loading")
                    : step === "client"
                      ? t("bookingPublic.confirm_booking")
                      : t("common.next")}
                </Button>
              </div>
            </>
          ) : (
            renderConfirmationStep()
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default BookingWidget;
