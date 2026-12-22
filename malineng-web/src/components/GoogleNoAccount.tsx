"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut, type User } from "firebase/auth";
import { UserPlus, LogIn, UserRoundSearch } from "lucide-react";
import { auth } from "@/lib/firebase";
import { ensureUserDoc } from "@/context/AuthContext";
import { friendlyError } from "@/lib/format";
import { Button, Card, ErrorText } from "@/components/ui";

/** Set right after a Google account makes a new profile, so the Account page logs it once the profile is live. */
export const GOOGLE_CREATED_KEY = "malineng:googleCreated";

/** True when the only way this user logs in is Google (no email/password or contact-number login). */
export function isGoogleOnly(user: User | null): boolean {
  return !!user && user.providerData.length > 0 && user.providerData.every((p) => p.providerId === "google.com");
}

/**
 * Shown when someone logs in with a Google account that has no profile yet.
 * Before, a bare profile was made at once, so residents who already had an account
 * (email or contact number) ended up with a second, empty one. Now they choose.
 */
export function GoogleNoAccount({ user }: { user: User }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "create" | "back">("");
  const [error, setError] = useState("");

  const create = async () => {
    setBusy("create");
    setError("");
    try {
      try {
        sessionStorage.setItem(GOOGLE_CREATED_KEY, user.email ?? "");
      } catch {
        /* storage blocked: the account is still made, just not logged */
      }
      await ensureUserDoc(user);
    } catch (err) {
      setError(friendlyError(err));
      setBusy("");
    }
  };

  /** Removes the Google login that was just made (it has no data), then back to the login page. */
  const back = async () => {
    setBusy("back");
    setError("");
    try {
      // Allowed right after signing in. If it fails (e.g. an older login), a sign-out is enough.
      await user.delete().catch(() => signOut(auth));
      router.replace("/login");
    } catch (err) {
      setError(friendlyError(err));
      setBusy("");
    }
  };

  return (
    <Card className="space-y-3 text-center">
      <UserRoundSearch className="mx-auto h-12 w-12 text-brand" aria-hidden />
      <p className="text-lg font-bold">Wala pang account na naka-link sa Google na ito</p>
      <p className="break-all text-sm font-semibold text-gray-700">{user.email}</p>
      <p className="text-sm text-gray-600">
        Kung may account ka na (ginawa gamit ang email o contact number), bumalik sa login at gamitin iyon para hindi madoble ang account mo.
      </p>
      <ErrorText>{error}</ErrorText>
      <Button full variant="outline" loading={busy === "back"} disabled={!!busy} onClick={back}>
        <LogIn className="h-4 w-4" aria-hidden /> May account na ako, bumalik sa login
      </Button>
      <Button full loading={busy === "create"} disabled={!!busy} onClick={create}>
        <UserPlus className="h-4 w-4" aria-hidden /> Gumawa ng bagong account
      </Button>
      <p className="text-xs text-gray-500">Pagkagawa, ilagay ang purok, contact at birthday bago mag-selfie.</p>
    </Card>
  );
}
