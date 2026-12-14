"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  Building2,
  Check,
  Clock,
  Loader2,
  Lock,
  MapPin,
} from "lucide-react";
import apiClient from "@/lib/api";
import { SALON_TIMEZONES, DEFAULT_SALON_TIMEZONE } from "@kira/shared";
import { authStorage } from "@/lib/auth-storage";
import { useTranslations } from "@/lib/use-translation";
import { RichText } from "@/components/rich-text";

type InviteContext = {
  email: string;
  tenantName: string;
  firstName: string | null;
  lastName: string | null;
  expiresAt: string;
};

export default function AcceptInvitePage() {
  const t = useTranslations();
  const router = useRouter();
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";

  const [invite, setInvite] = useState<InviteContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Step 1 — password
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");

  // Step 2 — address
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [country, setCountry] = useState("ES");
  const [phone, setPhone] = useState("");

  // Step 3 — timezone
  const [timezone, setTimezone] = useState(DEFAULT_SALON_TIMEZONE);
  // The terms (with the art. 28 processing agreement) and the privacy policy,
  // as on signup: recorded by the server with the new salon.
  const [acceptTerms, setAcceptTerms] = useState(false);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    apiClient
      .getInvite(token)
      .then((data) => {
        setInvite(data);
        if (data.firstName) setFirstName(data.firstName);
        if (data.lastName) setLastName(data.lastName);
      })
      .catch((e) => {
        const msg =
          e?.response?.data?.message ||
          t("acceptInvite.invalidInvite");
        setLoadError(typeof msg === "string" ? msg : JSON.stringify(msg));
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t is new on every render; the invite is read once per token.
  }, [token]);

  function nextFrom1() {
    if (password.length < 8) {
      setSubmitError(t("acceptInvite.passwordTooShort"));
      return;
    }
    if (password !== confirmPassword) {
      setSubmitError(t("acceptInvite.passwordsDiffer"));
      return;
    }
    setSubmitError(null);
    setStep(2);
  }

  function nextFrom2() {
    if (!street.trim() || !city.trim() || !postalCode.trim()) {
      setSubmitError(t("acceptInvite.addressRequired"));
      return;
    }
    setSubmitError(null);
    setStep(3);
  }

  async function submit() {
    if (!acceptTerms) {
      setSubmitError(t("acceptInvite.acceptTerms"));
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await apiClient.acceptInvite(token, {
        password,
        firstName: firstName.trim() || undefined,
        lastName: lastName.trim() || undefined,
        street: street.trim(),
        city: city.trim(),
        state: state.trim() || undefined,
        postalCode: postalCode.trim(),
        country,
        timezone,
        phone: phone.trim() || undefined,
        acceptTerms: true,
      });
      if (res?.accessToken) {
        // The refresh token arrived as an httpOnly cookie.
        authStorage().setItem("kira_auth_token", res.accessToken);
        authStorage().removeItem("kira_refresh_token");
      }
      setStep(4);
      // To the panel, where the setup overlay takes it from here (D10).
      setTimeout(() => router.push("/dashboard"), 1500);
    } catch (e: any) {
      const msg =
        e?.response?.data?.message ||
        e?.message ||
        t("acceptInvite.failed");
      setSubmitError(typeof msg === "string" ? msg : JSON.stringify(msg));
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <Centered>
        <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
        <p className="mt-3 text-slate-600">{t("acceptInvite.validating")}</p>
      </Centered>
    );
  }

  if (loadError) {
    return (
      <Centered>
        <AlertCircle className="w-10 h-10 text-red-500" />
        <h1 className="text-xl font-semibold mt-3">{t("acceptInvite.invalidTitle")}</h1>
        <p className="text-sm text-slate-600 mt-2 max-w-md text-center">
          {loadError}
        </p>
        <Link
          href="/login"
          className="mt-6 px-4 py-2 text-sm bg-slate-100 hover:bg-slate-200 rounded-md"
        >
          {t("acceptInvite.goToLogin")}
        </Link>
      </Centered>
    );
  }

  if (!invite) return null;

  const expiresAt = new Date(invite.expiresAt);
  const daysLeft = Math.max(
    0,
    Math.ceil((expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
  );

  return (
    <main className="min-h-screen bg-slate-50 py-12 px-4">
      <div className="max-w-xl mx-auto">
        <header className="mb-6 text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 bg-indigo-600 rounded-xl mb-3">
            <Building2 className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-bold">{t("acceptInvite.title")}</h1>
          <p className="text-sm text-slate-600 mt-1">
            {invite.tenantName} · {invite.email}
          </p>
          <p className="text-xs text-slate-500 mt-1 inline-flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {t("acceptInvite.expiresIn", { days: daysLeft })}
          </p>
        </header>

        <Stepper step={step} />

        <div className="mt-6 bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
          {step === 1 && (
            <Section icon={<Lock className="w-5 h-5" />} title={t("acceptInvite.passwordStep")}>
              <p className="text-sm text-slate-600 mb-4">
                {t("acceptInvite.passwordHint")}
              </p>
              <Field label={t("acceptInvite.firstName")}>
                <input
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  maxLength={80}
                  className={inputCls}
                  placeholder={t("acceptInvite.firstNamePlaceholder")}
                />
              </Field>
              <Field label={t("acceptInvite.lastName")}>
                <input
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  maxLength={80}
                  className={inputCls}
                  placeholder={t("acceptInvite.lastNamePlaceholder")}
                />
              </Field>
              <Field label={t("acceptInvite.password")}>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={8}
                  className={inputCls}
                  autoComplete="new-password"
                />
              </Field>
              <Field label={t("acceptInvite.repeatPassword")}>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  minLength={8}
                  className={inputCls}
                  autoComplete="new-password"
                />
              </Field>
              {submitError && <ErrorMsg>{submitError}</ErrorMsg>}
              <Nav>
                <span />
                <button type="button" onClick={nextFrom1} className={primaryBtn}>
                  {t("acceptInvite.continue")}
                </button>
              </Nav>
            </Section>
          )}

          {step === 2 && (
            <Section icon={<MapPin className="w-5 h-5" />} title={t("acceptInvite.addressStep")}>
              <Field label={t("acceptInvite.street")}>
                <input
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  maxLength={200}
                  className={inputCls}
                  placeholder={t("acceptInvite.streetPlaceholder")}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("acceptInvite.city")}>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    maxLength={80}
                    className={inputCls}
                    placeholder={t("acceptInvite.cityPlaceholder")}
                  />
                </Field>
                <Field label={t("acceptInvite.province")}>
                  <input
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    maxLength={80}
                    className={inputCls}
                    placeholder={t("acceptInvite.provincePlaceholder")}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("acceptInvite.postalCode")}>
                  <input
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    maxLength={20}
                    className={inputCls}
                    placeholder="28013"
                  />
                </Field>
                <Field label={t("acceptInvite.country")}>
                  <input
                    value={country}
                    onChange={(e) => setCountry(e.target.value.toUpperCase())}
                    maxLength={2}
                    className={inputCls}
                    placeholder="ES"
                  />
                </Field>
              </div>
              <Field label={t("acceptInvite.phone")}>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className={inputCls}
                  placeholder="+34 600 000 000"
                />
              </Field>
              {submitError && <ErrorMsg>{submitError}</ErrorMsg>}
              <Nav>
                <button type="button" onClick={() => setStep(1)} className={ghostBtn}>
                  {t("acceptInvite.back")}
                </button>
                <button type="button" onClick={nextFrom2} className={primaryBtn}>
                  {t("acceptInvite.continue")}
                </button>
              </Nav>
            </Section>
          )}

          {step === 3 && (
            <Section icon={<Clock className="w-5 h-5" />} title={t("acceptInvite.timezone")}>
              <p className="text-sm text-slate-600 mb-4">
                {t("acceptInvite.timezoneHint")}
              </p>
              <Field label={t("acceptInvite.timezone")}>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className={inputCls}
                >
                  {SALON_TIMEZONES.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </Field>
              <label className="mt-4 flex items-start gap-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={acceptTerms}
                  onChange={(e) => setAcceptTerms(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  <RichText
                    text={t("acceptInvite.terms")}
                    marks={{
                      terms: (c) => (
                        <a href="/legal/terms" target="_blank" rel="noopener noreferrer" className="text-indigo-700 underline">
                          {c}
                        </a>
                      ),
                      privacy: (c) => (
                        <a href="/legal/privacy" target="_blank" rel="noopener noreferrer" className="text-indigo-700 underline">
                          {c}
                        </a>
                      ),
                    }}
                  />
                </span>
              </label>
              {submitError && <ErrorMsg>{submitError}</ErrorMsg>}
              <Nav>
                <button type="button" onClick={() => setStep(2)} className={ghostBtn}>
                  {t("acceptInvite.back")}
                </button>
                <button
                  type="button"
                  onClick={submit}
                  disabled={submitting}
                  className={primaryBtn}
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin inline" />
                  ) : (
                    t("acceptInvite.create")
                  )}
                </button>
              </Nav>
            </Section>
          )}

          {step === 4 && (
            <div className="text-center py-8">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-emerald-100 rounded-full mb-3">
                <Check className="w-6 h-6 text-emerald-600" />
              </div>
              <h2 className="text-xl font-bold mb-2">{t("acceptInvite.done")}</h2>
              <p className="text-sm text-slate-600">
                {t("acceptInvite.redirecting")}
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

const inputCls =
  "w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500";
const primaryBtn =
  "inline-flex items-center justify-center px-4 py-2 text-sm bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50";
const ghostBtn =
  "px-4 py-2 text-sm border border-slate-300 rounded-md hover:bg-slate-50";

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <div className="text-center">{children}</div>
    </main>
  );
}

function Stepper({ step }: { step: number }) {
  const t = useTranslations();
  const labels = [t("acceptInvite.stepPassword"), t("acceptInvite.stepAddress"), t("acceptInvite.timezone")];
  return (
    <ol className="flex items-center justify-between gap-2">
      {labels.map((label, i) => {
        const n = i + 1;
        const done = step > n;
        const active = step === n;
        return (
          <li key={label} className="flex-1 flex items-center">
            <div
              className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-semibold ${
                done
                  ? "bg-emerald-600 text-white"
                  : active
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-200 text-slate-600"
              }`}
            >
              {done ? <Check className="w-4 h-4" /> : n}
            </div>
            <span
              className={`ml-2 text-xs ${
                active ? "text-slate-900 font-medium" : "text-slate-500"
              }`}
            >
              {label}
            </span>
            {i < labels.length - 1 && (
              <div
                className={`flex-1 h-px mx-2 ${
                  done ? "bg-emerald-600" : "bg-slate-200"
                }`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-4">
        <span className="text-indigo-600">{icon}</span>
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block mb-3">
      <span className="block text-sm font-medium text-slate-700 mb-1">{label}</span>
      {children}
    </label>
  );
}

function Nav({ children }: { children: React.ReactNode }) {
  return <div className="flex justify-between mt-4">{children}</div>;
}

function ErrorMsg({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 p-3 mt-2 bg-red-50 border border-red-200 rounded text-red-800 text-sm">
      <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
      <span>{children}</span>
    </div>
  );
}