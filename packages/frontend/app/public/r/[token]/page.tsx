"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Star, ExternalLink, Check, AlertCircle } from "lucide-react";
import { privacyPolicyUrl } from "@/lib/public-booking";
import { PUBLISH_CONSENT_TEXT } from "@/lib/reviews";
import { safeHttpUrl } from "@/lib/safe-url";
import { RichText } from "@/components/rich-text";
import { publicPageText as t } from "@/lib/translate";

const API =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

interface ReviewData {
  tenant: { name: string; slug: string; logo?: string | null } | null;
  professional?: { firstName: string } | null;
  service?: { name: string } | null;
  googleReviewLink?: string | null;
  submitted: boolean;
  rating: number | null;
  /** granted | declined | legacy, once answered. */
  publishConsent?: string | null;
}

/**
 * The page a client reaches from the post-visit review request.
 *
 * - The Google button is the same, with the same words, whatever the rating:
 *   showing it (or making it bigger) only for happy clients is review
 *   gating, which Google and consumer law forbid.
 * - The review is shown on the salon's site only if she ticks the box
 *   (unticked by default); otherwise it stays private and its rating counts
 *   in the average anonymously. The salon is the controller of the data.
 */
export default function PublicReviewPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token as string;
  const [data, setData] = useState<ReviewData | null>(null);
  const [error, setError] = useState<"invalid" | "expired" | "generic" | null>(null);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [publishConsent, setPublishConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [optOutMode, setOptOutMode] = useState(false);
  const [optedOut, setOptedOut] = useState(false);

  // The opt-out link in the email is this page with ?baja=1.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("baja") === "1") setOptOutMode(true);
  }, []);

  useEffect(() => {
    fetch(`${API}/public/r/${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (r.status === 410) throw new Error("expired");
        if (!r.ok) throw new Error("invalid");
        return r.json();
      })
      .then(setData)
      .catch((err) => setError(err.message === "expired" ? "expired" : "invalid"));
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (rating < 1) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${API}/public/r/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, comment: comment.trim() || undefined, publishConsent }),
      });
      if (res.status === 410) throw new Error("expired");
      if (!res.ok && res.status !== 409) throw new Error("generic");
      setData((d) =>
        d ? { ...d, submitted: true, rating, publishConsent: publishConsent ? "granted" : "declined" } : d,
      );
    } catch (err: any) {
      setError(err.message === "expired" ? "expired" : "generic");
    } finally {
      setSubmitting(false);
    }
  }

  function openGoogle() {
    // Fire-and-forget: the click is counted, the link opens regardless.
    fetch(`${API}/public/r/${encodeURIComponent(token)}/google-click`, {
      method: "POST",
      keepalive: true,
    }).catch(() => undefined);
  }

  async function optOut() {
    setSubmitting(true);
    try {
      const res = await fetch(`${API}/public/r/${encodeURIComponent(token)}/opt-out`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("generic");
      setOptedOut(true);
    } catch {
      setOptOutMode(false);
      setError("generic");
    } finally {
      setSubmitting(false);
    }
  }

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen flex items-center justify-center p-6 bg-gray-50">
      <div className="bg-white rounded-xl p-8 shadow max-w-md w-full text-center space-y-4">
        {children}
      </div>
    </div>
  );

  if (optedOut) {
    return shell(
      <>
        <Check className="w-12 h-12 text-green-600 mx-auto" />
        <h1 className="text-xl font-semibold">{t("publicPages.review.optedOutTitle")}</h1>
        <p className="text-sm text-gray-500">
          {data?.tenant
            ? t("publicPages.review.optedOutBodySalon", { salon: data.tenant.name })
            : t("publicPages.review.optedOutBody")}
        </p>
      </>,
    );
  }

  if (optOutMode && error !== "invalid") {
    return shell(
      <>
        <h1 className="text-xl font-semibold">{t("publicPages.review.optOutTitle")}</h1>
        <p className="text-sm text-gray-500">
          {data?.tenant
            ? t("publicPages.review.optOutBodySalon", { salon: data.tenant.name })
            : t("publicPages.review.optOutBody")}
        </p>
        <button
          onClick={optOut}
          disabled={submitting}
          className="w-full bg-gray-900 text-white py-2.5 rounded-lg disabled:opacity-50"
        >
          {t("publicPages.review.optOutConfirm")}
        </button>
        <button onClick={() => setOptOutMode(false)} className="text-sm text-gray-500 underline">
          {t("publicPages.review.back")}
        </button>
      </>,
    );
  }

  if (error) {
    return shell(
      <>
        <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
        <h1 className="font-semibold">
          {error === "expired"
            ? t("publicPages.review.expiredTitle")
            : error === "invalid"
              ? t("publicPages.common.invalidLink")
              : t("publicPages.common.somethingFailed")}
        </h1>
        <p className="text-sm text-gray-500">
          {error === "generic" ? t("publicPages.common.tryAgainSoon") : t("publicPages.review.linksLast")}
        </p>
      </>,
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center text-gray-500">
        {t("publicPages.common.loading")}
      </div>
    );
  }

  const salon = data.tenant?.name ?? t("publicPages.review.theSalon");

  if (data.submitted) {
    const listed = data.publishConsent === "granted" || data.publishConsent === "legacy";
    return shell(
      <>
        <Check className="w-12 h-12 text-green-600 mx-auto" />
        <h1 className="text-xl font-semibold">{t("publicPages.review.thanksTitle")}</h1>
        <p className="text-sm text-gray-500">
          {listed ? t("publicPages.review.thanksListed", { salon }) : t("publicPages.review.thanksPrivate", { salon })}
        </p>
        {safeHttpUrl(data.googleReviewLink) && (
          <div className="space-y-2">
            <p className="text-sm text-gray-700">{t("publicPages.review.googleAlso")}</p>
            <a
              href={safeHttpUrl(data.googleReviewLink)!}
              target="_blank"
              rel="noreferrer"
              onClick={openGoogle}
              className="inline-flex items-center gap-2 border border-gray-300 text-gray-800 px-4 py-2 rounded-lg hover:bg-gray-50"
            >
              <ExternalLink className="w-4 h-4" /> {t("publicPages.review.googleButton")}
            </a>
          </div>
        )}
      </>,
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-purple-50 to-white p-6">
      <div className="max-w-md mx-auto bg-white rounded-2xl shadow p-6 space-y-5">
        <div className="text-center">
          {data.tenant?.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.tenant.logo}
              alt={salon}
              className="w-14 h-14 mx-auto rounded-full object-cover mb-2"
            />
          ) : null}
          <h1 className="text-xl font-semibold text-gray-900">
            {t("publicPages.review.title", { salon })}
          </h1>
          {(data.service || data.professional) && (
            <p className="text-sm text-gray-500">
              {data.service?.name}
              {data.service && data.professional ? " · " : ""}
              {data.professional
                ? t("publicPages.review.withProfessional", { name: data.professional.firstName })
                : ""}
            </p>
          )}
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div
            className="flex items-center justify-center gap-1"
            role="radiogroup"
            aria-label={t("publicPages.review.ratingLabel")}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={n === 1 ? t("publicPages.review.starOne", { n }) : t("publicPages.review.starMany", { n })}
                onClick={() => setRating(n)}
                onMouseEnter={() => setHover(n)}
                onMouseLeave={() => setHover(0)}
              >
                <Star
                  className={`w-9 h-9 transition ${
                    n <= (hover || rating)
                      ? "fill-yellow-400 text-yellow-400"
                      : "text-gray-300"
                  }`}
                />
              </button>
            ))}
          </div>

          <textarea
            rows={4}
            maxLength={2000}
            placeholder={t("publicPages.review.commentPlaceholder")}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            className="w-full border border-gray-300 rounded-lg p-3 text-sm"
          />

          <label className="flex items-start gap-2 text-left text-sm text-gray-700">
            <input
              type="checkbox"
              checked={publishConsent}
              onChange={(e) => setPublishConsent(e.target.checked)}
              className="mt-0.5"
            />
            <span>{PUBLISH_CONSENT_TEXT}</span>
          </label>

          <p className="text-xs text-gray-500 text-left">
            <RichText
              text={t("publicPages.review.privateNote")}
              params={{ salon }}
              marks={{
                a: (content) => (
                  <a href={privacyPolicyUrl()} target="_blank" rel="noreferrer" className="underline">
                    {content}
                  </a>
                ),
              }}
            />
          </p>

          <button
            type="submit"
            disabled={rating < 1 || submitting}
            className="w-full bg-purple-600 text-white py-2.5 rounded-lg hover:bg-purple-700 disabled:opacity-50"
          >
            {submitting ? t("publicPages.common.sending") : t("publicPages.review.submit")}
          </button>
        </form>

        <div className="text-center">
          <button onClick={() => setOptOutMode(true)} className="text-xs text-gray-400 underline">
            {t("publicPages.review.noMoreRequests")}
          </button>
        </div>
      </div>
    </div>
  );
}
