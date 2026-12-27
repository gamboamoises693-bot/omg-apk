"use client";

import { useState } from "react";
import { BellRing } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { sendVerifyReminder } from "@/lib/verifyReminder";
import { logActivity } from "@/lib/activity";
import { friendlyError } from "@/lib/format";
import type { UserProfile } from "@/lib/types";
import { Button } from "@/components/ui";
import { useToast } from "@/components/Toast";

type Person = Pick<UserProfile, "fullName" | "purok" | "contact" | "birthday"> & { id: string };

const STEP_WORD = { details: "kulang ang detalye", selfie: "wala pang selfie", rejected: "ulitin ang selfie", pending: "sinusuri pa", verified: "verified na" } as const;

function useSender() {
  const { user, profile, isSuperAdmin } = useAuth();
  if (!user || !profile) return null;
  return { uid: user.uid, fullName: profile.fullName, role: isSuperAdmin ? "Super Admin" : profile.position ?? "" };
}

/** One resident: a chat message that says exactly what they still need to do. */
export function RemindButton({ u }: { u: Person }) {
  const sender = useSender();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState("");

  const send = async () => {
    if (!sender) return;
    setBusy(true);
    try {
      const state = await sendVerifyReminder({ ...u, uid: u.id }, sender);
      logActivity("Verification", `Pinaalalahanan si ${u.fullName} (${STEP_WORD[state.step]})`, u.id);
      setSent(STEP_WORD[state.step]);
      toast(`Naipadala ang paalala kay ${u.fullName}.`);
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      <Button variant="outline" full loading={busy} disabled={!!sent} onClick={send}>
        <BellRing className="h-4 w-4" aria-hidden /> {sent ? "Naipadala ang paalala" : "Paalalahanan sa chat kung ano ang kulang"}
      </Button>
      <p className="text-center text-xs text-gray-500">{sent ? `Sinabi sa kanya: ${sent}. Makikita niya ito sa Chat.` : "Makikita niya ito sa Chat, may badge at notification."}</p>
    </div>
  );
}

/** Every resident in the "Di verified" list, one message each. */
export function RemindAllButton({ people }: { people: Person[] }) {
  const sender = useSender();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");

  const sendAll = async () => {
    if (!sender || people.length === 0) return;
    if (!confirm(`Padalhan ng paalala sa chat ang ${people.length} na hindi pa verified? Sasabihin sa bawat isa kung ano ang kulang sa kanya.`)) return;
    setBusy(true);
    let ok = 0;
    let failed = 0;
    for (const [i, u] of people.entries()) {
      setProgress(`${i + 1}/${people.length}`);
      try {
        await sendVerifyReminder({ ...u, uid: u.id }, sender);
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    logActivity("Verification", `Pinaalalahanan ang ${ok} na hindi pa verified`);
    toast(failed ? `Naipadala sa ${ok}. Hindi naipadala sa ${failed}.` : `Naipadala ang paalala sa ${ok}.`, failed ? "error" : undefined);
    setProgress("");
    setBusy(false);
  };

  return (
    <Button variant="soft" full className="mb-3" loading={busy} onClick={sendAll}>
      <BellRing className="h-4 w-4" aria-hidden /> {busy ? `Ipinapadala ${progress}...` : `Paalalahanan lahat sa chat (${people.length})`}
    </Button>
  );
}
