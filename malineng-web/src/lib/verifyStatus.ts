import { listLabels, missingDetails } from "@/lib/profileComplete";
import type { UserProfile, Verification } from "@/lib/types";

/**
 * Where a resident is on the way to being verified, and what they must do next.
 * Used by the Home card, the result notification and the admin's reminder message.
 */
export type VerifyStep = "verified" | "details" | "selfie" | "pending" | "rejected";

export interface VerifyState {
  step: VerifyStep;
  /** Missing profile details, e.g. ["Birthday", "Contact number"]. */
  missing: string[];
  /** Why the selfie was rejected (only for "rejected"). */
  reason: string;
}

type Details = Pick<UserProfile, "purok" | "contact" | "birthday">;

export function verifyState(profile: Details | null | undefined, verification: Pick<Verification, "status" | "reason"> | null | undefined, verified: boolean): VerifyState {
  const missing = profile ? missingDetails(profile) : [];
  if (verified) return { step: "verified", missing, reason: "" };
  // Missing details come first: the selfie cannot be sent (or approved) without them.
  if (missing.length > 0) return { step: "details", missing, reason: "" };
  if (!verification) return { step: "selfie", missing, reason: "" };
  if (verification.status === "rejected") return { step: "rejected", missing, reason: verification.reason ?? "" };
  if (verification.status === "pending") return { step: "pending", missing, reason: "" };
  return { step: "selfie", missing, reason: "" };
}

/** The reminder an admin sends in the resident's help chat (Tagalog, at most 500 characters). */
export function reminderText(firstName: string, s: VerifyState): string {
  const hi = `Magandang araw, ${firstName}! Paalala mula sa Barangay Malineng: hindi pa verified ang account mo.`;
  switch (s.step) {
    case "details":
      return `${hi} Kulang pa ang ${listLabels(s.missing)} mo. Buksan ang app, pumunta sa Account, kumpletuhin ito, at mag-selfie sa "I-verify ang account ko".`;
    case "selfie":
      return `${hi} Wala ka pang selfie. Buksan ang app at pindutin ang "I-verify ang account ko" sa Home para mag-selfie.`;
    case "rejected":
      return `${hi} Kailangang ulitin ang selfie${s.reason ? ` (${s.reason})` : ""}. Buksan ang app at pindutin ang "Ulitin ang selfie" sa Home.`;
    case "pending":
      return `Magandang araw, ${firstName}! Natanggap namin ang selfie mo at sinusuri pa ito ng barangay. Salamat sa paghihintay.`;
    default:
      return `Magandang araw, ${firstName}! Verified na ang account mo. Makikita mo na ang Barangay ID mo sa Home.`;
  }
}
