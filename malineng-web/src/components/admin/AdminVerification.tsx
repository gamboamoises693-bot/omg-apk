"use client";

import { ensureVerifiedSet, verifiedSetAdd, verifiedSetRef, verifiedSetRemove } from "@/lib/verified";
import { useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { BadgeCheck, Phone, XCircle } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useCollection } from "@/lib/useCollection";
import { logActivity } from "@/lib/activity";
import { refreshPublicStatsQuietly } from "@/lib/stats";
import { REJECT_REASONS } from "@/lib/constants";
import { listLabels, missingDetails } from "@/lib/profileComplete";
import { formatDate, friendlyError, telHref, timeAgo, tsToMillis } from "@/lib/format";
import type { Verification, VerificationStatus } from "@/lib/types";
import { Badge, Button, EmptyState, FilterTabs, Modal, Select, Spinner } from "@/components/ui";
import { useToast } from "@/components/Toast";
import { ChatWithButton } from "@/components/ChatWithButton";
import { VerifyInPersonButton } from "@/components/admin/VerifyInPerson";

const verificationsCollection = collection(db, "verifications");
const TABS: { key: VerificationStatus; label: string }[] = [
  { key: "pending", label: "Naghihintay" },
  { key: "verified", label: "Verified" },
  { key: "rejected", label: "Rejected" },
];

function age(birthday: string): string {
  if (!birthday) return "";
  const b = new Date(`${birthday}T00:00:00`);
  if (Number.isNaN(b.getTime())) return "";
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  if (now < new Date(now.getFullYear(), b.getMonth(), b.getDate())) a -= 1;
  return ` (${a})`;
}

function Review({ v, onClose }: { v: Verification; onClose: () => void }) {
  const { user, profile } = useAuth();
  const toast = useToast();
  const [reason, setReason] = useState<string>(REJECT_REASONS[0]);
  const [busy, setBusy] = useState(false);
  // The details as they are NOW on the profile: the copy in the verification is from when the selfie was sent,
  // so a resident who completed the profile afterwards (e.g. a Google sign-in) is checked against the new details.
  const [current, setCurrent] = useState<Pick<Verification, "fullName" | "purok" | "birthday" | "contact"> | null>(null);
  useEffect(() => {
    getDoc(doc(db, "users", v.uid))
      .then((s) => {
        if (!s.exists()) return setCurrent(null);
        const d = s.data();
        setCurrent({ fullName: d.fullName ?? "", purok: d.purok ?? "", birthday: d.birthday ?? "", contact: d.contact ?? "" });
      })
      .catch(() => setCurrent(null));
  }, [v.uid]);
  const shown = current ?? v;
  const missing = missingDetails(shown);
  const stale = !!current && (["fullName", "purok", "birthday", "contact"] as const).some((k) => (v[k] ?? "") !== current[k]);
  useEffect(() => {
    if (missing.length > 0) setReason(REJECT_REASONS[1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing.length]);

  /** Keeps verifications/{uid} (private) and verifiedUsers/{uid} (public badge flag) in sync. */
  const decide = async (status: "verified" | "rejected") => {
    if (!user || !profile) return;
    setBusy(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "verifications", v.uid), {
        status,
        reason: status === "rejected" ? reason : "",
        reviewedBy: user.uid,
        reviewedByName: profile.fullName,
        reviewedAt: serverTimestamp(),
        // Verified with the profile's current details (the rules check that they match the profile).
        ...(status === "verified" && stale && current ? current : {}),
      });
      const flag = doc(db, "verifiedUsers", v.uid);
      if (status === "verified") batch.set(flag, { name: shown.fullName, verifiedAt: serverTimestamp(), verifiedBy: profile.fullName });
      else batch.delete(flag);
      batch.set(verifiedSetRef(), status === "verified" ? verifiedSetAdd(v.uid) : verifiedSetRemove(v.uid), { merge: true });
      await batch.commit();
      refreshPublicStatsQuietly();
      logActivity("Verification", status === "verified" ? `Nag-verify ng account ni ${shown.fullName} (${shown.purok})` : `Nag-reject ng selfie ni ${v.fullName}: ${reason}`, v.uid);
      toast(status === "verified" ? `Na-verify si ${v.fullName}.` : `Na-reject. Makikita ni ${v.fullName} ang dahilan.`);
      onClose();
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={v.selfie} alt={`Selfie ni ${v.fullName}`} className="mx-auto aspect-[3/4] w-full max-w-[15rem] rounded-2xl object-cover" />
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-gray-500">Pangalan</dt><dd className="font-semibold">{shown.fullName}</dd>
        <dt className="text-gray-500">Purok</dt><dd className="font-semibold">{shown.purok || "—"}</dd>
        <dt className="text-gray-500">Birthday</dt><dd className="font-semibold">{shown.birthday ? `${formatDate(shown.birthday)}${age(shown.birthday)}` : "—"}</dd>
        <dt className="text-gray-500">Contact</dt><dd className="font-semibold">{shown.contact || "—"}</dd>
        <dt className="text-gray-500">Email</dt><dd className="break-all font-semibold">{v.email || "—"}</dd>
        <dt className="text-gray-500">Ipinadala</dt><dd>{timeAgo(v.submittedAt)}</dd>
        {v.reviewedByName && (<><dt className="text-gray-500">Sinuri ni</dt><dd>{v.reviewedByName} · {timeAgo(v.reviewedAt)}</dd></>)}
      </dl>
      {stale && <p className="text-xs text-gray-500">Ito ang detalye sa profile niya ngayon (binago pagkatapos ng selfie).</p>}
      {shown.contact && (
        <a href={telHref(shown.contact)} className="flex items-center justify-center gap-2 rounded-xl bg-brand-light py-2.5 text-sm font-bold text-brand">
          <Phone className="h-4 w-4" /> Tawagan para makumpirma
        </a>
      )}
      <ChatWithButton uid={v.uid} name={v.fullName} />
      <p className="text-xs text-gray-500">Tingnan kung kilala mo ang tao at kung tugma ang edad at purok. Kapag hindi sigurado, tawagan muna.</p>

      {missing.length > 0 && v.status !== "verified" && (
        <p className="rounded-xl bg-yellow-50 p-3 text-sm text-yellow-900">
          <b>Kulang ang detalye:</b> {listLabels(missing)}. Hindi pa ito ma-verify. I-reject na may dahilang &ldquo;Kulang ang detalye&rdquo; para makumpleto niya sa Account at magpadala ulit.
        </p>
      )}
      {v.status !== "verified" && missing.length === 0 && (
        <Button full loading={busy} onClick={() => decide("verified")}><BadgeCheck className="h-4 w-4" /> I-verify</Button>
      )}
      {v.status !== "rejected" && (
        <div className="space-y-2 rounded-xl bg-red-50 p-3">
          <Select label="Dahilan ng pag-reject" options={REJECT_REASONS} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button variant="danger" full loading={busy} onClick={() => decide("rejected")}>
            <XCircle className="h-4 w-4" /> {v.status === "verified" ? "Bawiin ang verification" : "I-reject"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function AdminVerification() {
  const { data, loading } = useCollection<Verification>(verificationsCollection);
  const [tab, setTab] = useState<VerificationStatus>("pending");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  // One-time: build stats/verifiedSet (the single document every badge reads) if it does not exist yet.
  useEffect(() => {
    ensureVerifiedSet().catch((err) => console.warn("[verified] could not build the set:", err));
  }, []);

  const list = useMemo(() => {
    const t = search.trim().toLowerCase();
    return data
      .filter((v) => v.status === tab && (!t || `${v.fullName} ${v.purok}`.toLowerCase().includes(t)))
      .sort((a, b) => tsToMillis(a.submittedAt) - tsToMillis(b.submittedAt)); // oldest first = fair queue
  }, [data, tab, search]);
  const open = data.find((v) => v.id === openId) ?? null;

  if (loading) return <Spinner />;

  return (
    <div>
      <VerifyInPersonButton />
      <FilterTabs
        label="Status ng verification"
        value={tab}
        onChange={setTab}
        options={TABS.map((t) => ({ value: t.key, label: t.label, count: data.filter((v) => v.status === t.key).length, tone: t.key === "pending" ? "alert" : "neutral" }))}
      />
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Hanapin ang pangalan o purok..." className="mb-3 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5" aria-label="Hanapin" />

      {list.length === 0 ? (
        <EmptyState title={tab === "pending" ? "Walang naghihintay ng verification" : "Wala pa dito"} />
      ) : (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-2xl bg-white shadow-card">
          {list.map((v) => (
            <li key={v.id}>
              <button onClick={() => setOpenId(v.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left active:bg-gray-50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={v.selfie} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{v.fullName}</p>
                  <p className="truncate text-xs text-gray-500">{v.purok || "Walang purok"} · {timeAgo(v.submittedAt)}</p>
                </div>
                <Badge color={v.status === "verified" ? "blue" : v.status === "rejected" ? "red" : "gold"}>
                  {v.status === "verified" ? "✓ Verified" : v.status === "rejected" ? "Rejected" : "Naghihintay"}
                </Badge>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!open} onClose={() => setOpenId(null)} title="Verification">
        {open && <Review key={open.id} v={open} onClose={() => setOpenId(null)} />}
      </Modal>
    </div>
  );
}
