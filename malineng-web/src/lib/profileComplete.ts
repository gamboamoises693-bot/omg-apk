/**
 * The details a resident must fill in before the Barangay can verify them
 * (and before the Barangay ID makes sense). Google sign-in creates a profile
 * without them, so every place that sends or approves a verification checks this.
 */
export type ProfileDetails = { purok?: string; contact?: string; birthday?: string };

const REQUIRED: { key: keyof ProfileDetails; label: string }[] = [
  { key: "purok", label: "Purok" },
  { key: "contact", label: "Contact number" },
  { key: "birthday", label: "Birthday" },
];

/** Labels of the required details that are still empty (empty list = complete). */
export function missingDetails(p: ProfileDetails | null | undefined): string[] {
  return REQUIRED.filter(({ key }) => !String(p?.[key] ?? "").trim()).map(({ label }) => label);
}

/** "Purok, Contact number at Birthday" */
export function listLabels(labels: string[]): string {
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} at ${labels[labels.length - 1]}`;
}
