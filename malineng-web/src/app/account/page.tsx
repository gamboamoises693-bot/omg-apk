"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { BadgeCheck, Ban, Camera, CalendarCheck, IdCard, Pill, Clock, LogOut, ShieldCheck, Store, Trash2, UserRound, Briefcase, Users, XCircle } from "lucide-react";
import { EmailAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup, updatePassword } from "firebase/auth";
import { isContactEmail } from "@/lib/phoneLogin";
import { CIVIL_STATUS_OPTIONS, SEX_OPTIONS } from "@/lib/constants";
import { db, googleProvider } from "@/lib/firebase";
import { logActivity, roleLabel } from "@/lib/activity";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { deleteListing, isExpired, repostListing, timeLeft } from "@/lib/listings";
import { ensureUserDoc, useAuth } from "@/context/AuthContext";
import { useCollection } from "@/lib/useCollection";
import { usePuroks } from "@/lib/useSettings";
import { formatPeso, friendlyError, sortNewest } from "@/lib/format";
import type { Job, Listing } from "@/lib/types";
import { Badge, Button, Card, ErrorText, Input, LinkButton, Modal, PageHeader, SectionTitle, Select, Spinner } from "@/components/ui";
import { LoginGate } from "@/components/LoginGate";
import { TextSizeSetting } from "@/components/TextSizeSetting";
import { LookSetting } from "@/components/LookSetting";
import { LanguageToggle } from "@/components/LanguageToggle";
import { InstallAppCard } from "@/components/InstallApp";
import { NotifySettings } from "@/components/NotifySettings";
import { HelpSetupLink } from "@/components/HelpSetupLink";
import { useToast } from "@/components/Toast";
import { FIELD_LABEL, changedFields, identityOf, useMyProfileChange, type Identity, type ProfileChange } from "@/lib/profileChange";
import { PHONE_TAKEN_MESSAGE, claimPhoneInBatch, normalizePhone, phoneOwner, releasePhone } from "@/lib/phone";
import { Avatar } from "@/components/Avatar";
import { GOOGLE_CREATED_KEY, GoogleNoAccount, isGoogleOnly } from "@/components/GoogleNoAccount";
import { compressToDataUrl } from "@/lib/upload";

const STATUS_BADGE = {
  pending: { label: "Naghihintay", color: "gold" },
  approved: { label: "Approved", color: "green" },
  rejected: { label: "Rejected", color: "red" },
} as const;

function ProfileForm() {
  const { user, profile, needsProfile, isSuperAdmin } = useAuth();
  const puroks = usePuroks();
  const toast = useToast();
  const change = useMyProfileChange(user?.uid);
  const [form, setForm] = useState<Identity>(identityOf(null));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (profile) setForm(identityOf(profile));
  }, [profile]);

  const pending = change?.status === "pending";
  // Once name, purok and contact are set, every change is a request that the Barangay approves.
  const complete = !!(profile?.fullName && profile?.purok && profile?.contact);

  const update = (key: keyof Identity) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !profile || pending) return;
    if (!form.fullName.trim() || !form.purok || !form.contact.trim() || !form.birthday) return setError("Kailangan ang pangalan, purok, contact at birthday.");
    const contact = normalizePhone(form.contact);
    if (!contact) return setError("Mali ang contact number. Halimbawa: 09171234567");
    const next: Identity = { fullName: form.fullName.trim().slice(0, 120), purok: form.purok, contact, birthday: form.birthday, sex: form.sex, civilStatus: form.civilStatus };
    const old = identityOf(profile);
    const diff = changedFields(old, next);
    if (diff.length === 0) return setError("Wala kang binago.");
    setSaving(true);
    setError("");
    try {
      const contactChanged = next.contact !== old.contact;
      const owner = contactChanged ? await phoneOwner(next.contact, user.uid) : "mine";
      if (owner === "taken") throw new Error(PHONE_TAKEN_MESSAGE);
      // Filling in a field that was still empty (first-time profile) or the Super Admin's own edit: saved at once.
      // Anything else (changing a value that is already set) is a request for the Barangay to approve.
      const direct = isSuperAdmin || diff.every((k) => old[k] === "");
      if (!direct) {
        await setDoc(doc(db, "profileChanges", user.uid), { uid: user.uid, current: old, requested: next, status: "pending", createdAt: serverTimestamp() });
        logActivity("Account", `Humingi ng pagbabago si ${old.fullName}: ${diff.map((k) => `${FIELD_LABEL[k]} ${old[k] || "—"} → ${next[k] || "—"}`).join(", ")}`, user.uid);
        toast("Naipadala ang request. Hintayin ang approval ng Barangay.");
        return;
      }
      // role is intentionally NOT included: residents cannot change it (enforced by rules).
      const batch = writeBatch(db);
      batch.update(doc(db, "users", user.uid), next);
      if (owner === "free") claimPhoneInBatch(batch, next.contact, user.uid);
      await batch.commit();
      // Free the old number so its owner can use it again.
      if (contactChanged && old.contact) await releasePhone(old.contact, user.uid);
      logActivity("Account", `Nag-update ng profile si ${next.fullName}: ${diff.map((k) => FIELD_LABEL[k]).join(", ")}`, user.uid);
      toast("Na-save ang profile mo.");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  /** Withdraws a pending request, or clears a decided one. */
  const clearChange = async () => {
    if (!user) return;
    try {
      await deleteDoc(doc(db, "profileChanges", user.uid));
      if (pending) logActivity("Account", `Binawi ni ${change?.current.fullName} ang request sa pagbabago ng profile`, user.uid);
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };

  return (
    <Card>
      {needsProfile && <p className="mb-3 rounded-xl bg-gold-light p-3 font-semibold text-yellow-900">Pakikumpleto ang profile mo (Purok, Contact at Birthday) para ma-verify at magamit ang lahat ng features.</p>}
      {change && <ChangeBanner change={change} onClear={clearChange} />}
      <form onSubmit={handleSave} className="space-y-4">
        <fieldset disabled={pending} className="space-y-4 disabled:opacity-60">
          <Input label="Buong Pangalan" value={form.fullName} onChange={update("fullName")} required />
          <Select label="Purok" options={puroks} placeholder="-- Pumili --" value={form.purok} onChange={update("purok")} required />
          <Input label="Contact Number" type="tel" inputMode="tel" value={form.contact} onChange={update("contact")} required hint="Isang numero = isang account" />
          <Input label="Birthday" type="date" value={form.birthday} onChange={update("birthday")} required />
          <div className="grid grid-cols-2 gap-2">
            <Select label="Kasarian" options={SEX_OPTIONS} placeholder="-- Pumili --" value={form.sex} onChange={update("sex")} />
            <Select label="Civil status" options={CIVIL_STATUS_OPTIONS} placeholder="-- Pumili --" value={form.civilStatus} onChange={update("civilStatus")} />
          </div>
          <p className="-mt-2 text-xs text-gray-500">Lalabas ang Kasarian at Civil status sa Barangay ID mo.</p>
        </fieldset>
        {complete && !isSuperAdmin && !pending && <p className="text-xs text-gray-500">Ang pagbabago sa detalye ay kailangan ng approval ng Barangay. Hangga&apos;t hindi pa naaaprubahan, ang lumang detalye ang ginagamit.</p>}
        <ErrorText>{error}</ErrorText>
        {!pending && <Button type="submit" full loading={saving}>{complete && !isSuperAdmin ? "Ipadala para sa approval" : "I-save ang Profile"}</Button>}
      </form>
    </Card>
  );
}

/** Change the password (email or contact-number accounts). Firebase wants the current password first. */
function ChangePassword() {
  const { user } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!user || !user.providerData.some((p) => p.providerId === "password")) return null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError("Dapat 8 characters pataas ang bagong password.");
    setBusy(true);
    setError("");
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? "", current));
      await updatePassword(user, next);
      logActivity("Account", "Nagpalit ng password", user.uid);
      toast("Napalitan na ang password mo.");
      setOpen(false);
      setCurrent("");
      setNext("");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mt-4">
      {!open ? (
        <Button variant="outline" full onClick={() => setOpen(true)}>Palitan ang password</Button>
      ) : (
        <form onSubmit={save} className="space-y-3">
          <Input label="Kasalukuyang password" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
          <Input label="Bagong password" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" hint="8 characters pataas" required />
          <ErrorText>{error}</ErrorText>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Kanselahin</Button>
            <Button type="submit" loading={busy}>I-save</Button>
          </div>
        </form>
      )}
    </Card>
  );
}

/** Chat "Nakita" marks: on by default. Turning it off hides your marks and also hides other people's from you. */
function SeenSetting() {
  const { user, profile } = useAuth();
  const toast = useToast();
  if (!user || !profile) return null;
  const on = profile.hideSeen !== true;
  const toggle = async (next: boolean) => {
    try {
      await updateDoc(doc(db, "users", user.uid), { hideSeen: !next });
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };
  return (
    <label className="mt-3 flex items-start gap-2 border-t border-gray-100 pt-3 text-sm">
      <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} className="mt-1" />
      <span>
        <b>Ipakita na nabasa ko ang mensahe</b>
        <span className="block text-xs text-gray-500">Sa chat ng mga staff, sa Developer at sa Purok mo. Kapag in-off, hindi mo rin makikita kung sino ang nakabasa ng mensahe mo.</span>
      </span>
    </label>
  );
}

/** Before → after for each field that was asked to change. */
function ChangeDiff({ from, to }: { from: Identity; to: Identity }) {
  return (
    <div className="space-y-0.5 text-sm">
      {changedFields(from, to).map((k) => (
        <p key={k}>
          <span className="text-gray-500">{FIELD_LABEL[k]}: </span>
          <span className="text-gray-500 line-through">{from[k] || "—"}</span> → <b className="text-green-700">{to[k] || "—"}</b>
        </p>
      ))}
    </div>
  );
}

/** Status of the resident's change request: waiting, approved or rejected. */
function ChangeBanner({ change, onClear }: { change: ProfileChange; onClear: () => void }) {
  const tone = change.status === "pending" ? "bg-gold-light text-yellow-900" : change.status === "approved" ? "bg-green-50 text-green-900" : "bg-red-50 text-red-800";
  return (
    <div className={`mb-3 space-y-1.5 rounded-xl p-3 ${tone}`}>
      <p className="font-bold">
        {change.status === "pending" ? "⏳ Naghihintay ng approval ng Barangay" : change.status === "approved" ? "✓ Naaprubahan ang pagbabago sa profile" : "Hindi naaprubahan ang pagbabago"}
      </p>
      <ChangeDiff from={change.current} to={change.requested} />
      {change.status === "rejected" && change.reason && <p className="text-sm">Dahilan: {change.reason}</p>}
      <button type="button" onClick={onClear} className="text-xs font-bold underline">
        {change.status === "pending" ? "Bawiin ang request" : "Sige, nabasa ko"}
      </button>
    </div>
  );
}

function MyListings() {
  const { user } = useAuth();
  const toast = useToast();
  const q = useMemo(() => (user ? query(collection(db, "listings"), where("sellerId", "==", user.uid)) : null), [user]);
  const { data, loading } = useCollection<Listing>(q);
  const items = useMemo(() => sortNewest(data), [data]);

  const remove = async (id: string) => {
    if (!confirm("Burahin ang paninda na ito? (Hal. sold na)")) return;
    try {
      await deleteListing(id);
      toast("Nabura na.");
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };

  return (
    <>
      <SectionTitle>Mga Paninda Ko</SectionTitle>
      {loading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Card className="text-center text-gray-500">
          Wala ka pang paninda. <Link href="/tindahan/magbenta" className="font-bold text-brand underline">Magbenta ngayon</Link>
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((l) => {
            const expired = l.status === "approved" && isExpired(l);
            const badge = STATUS_BADGE[l.status];
            return (
              <Card key={l.id} className="flex items-center gap-3">
                {l.photoURL ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={l.photoURL} alt="" className="h-16 w-16 rounded-xl object-cover" />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-surface"><Store className="h-6 w-6 text-gray-300" /></div>
                )}
                <Link href={`/tindahan/item?id=${l.id}`} className="min-w-0 flex-1">
                  <p className="truncate font-bold">{l.title}</p>
                  <p className="font-semibold text-brand">{formatPeso(l.price)}</p>
                  <div className="mt-1 flex gap-1">
                    <Badge color={badge.color}>{badge.label}</Badge>
                    {expired ? <Badge color="red">Expired</Badge> : l.status === "approved" && <Badge color="gray">⏱ {timeLeft(l)}</Badge>}
                  </div>
                  {expired && (
                    <button
                      onClick={async (e) => {
                        e.preventDefault();
                        try {
                          await repostListing(l);
                          logActivity("Tindahan", `Nag-post ulit ng paninda: “${l.title}”`);
                          toast("Naipadala ulit! Lalabas ito kapag na-approve.");
                        } catch (err) {
                          toast(friendlyError(err), "error");
                        }
                      }}
                      className="mt-1.5 rounded-lg bg-brand px-3 py-1 text-xs font-bold text-white"
                    >
                      ↻ I-post ulit
                    </button>
                  )}
                </Link>
                <button onClick={() => remove(l.id)} className="rounded-full p-2 text-gray-400" aria-label="Burahin">
                  <Trash2 className="h-5 w-5" />
                </button>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

function MyJobs() {
  const { user } = useAuth();
  const toast = useToast();
  const q = useMemo(() => (user ? query(collection(db, "jobs"), where("posterId", "==", user.uid)) : null), [user]);
  const { data } = useCollection<Job>(q);
  if (data.length === 0) return null;

  const remove = async (id: string) => {
    if (!confirm("Burahin ang trabaho na ito? (Hal. may nakuha na)")) return;
    try {
      await deleteDoc(doc(db, "jobs", id));
      toast("Nabura na.");
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };

  return (
    <>
      <SectionTitle>Mga Trabahong Pinost Ko</SectionTitle>
      <div className="space-y-2">
        {sortNewest(data).map((j) => (
          <Card key={j.id} className="flex items-center gap-3">
            <Briefcase className="h-6 w-6 text-brand" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{j.title}</p>
              <Badge color={STATUS_BADGE[j.status]?.color ?? "gray"}>{STATUS_BADGE[j.status]?.label ?? j.status}</Badge>
            </div>
            <button onClick={() => remove(j.id)} className="rounded-full p-2 text-gray-400" aria-label="Burahin">
              <Trash2 className="h-5 w-5" />
            </button>
          </Card>
        ))}
      </div>
    </>
  );
}

/** Selfie verification status card. */
/** For a resident registered at the Barangay Hall by the Kapitan or Secretary: where the Developer's final approval stands. */
function HallStatusBanner() {
  const { user, isVerified } = useAuth();
  const [reg, setReg] = useState<{ status: string; reason?: string } | null>(null);
  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, "hallRegistrations", user.uid), (s) => setReg(s.exists() ? (s.data() as { status: string; reason?: string }) : null), () => setReg(null));
  }, [user]);
  if (!reg || isVerified || reg.status === "approved") return null;
  return reg.status === "pending" ? (
    <p className="mb-3 rounded-2xl bg-gold-light p-3 text-sm text-yellow-900"><b>⏳ Hinihintay ang final approval ng Developer.</b> Nairehistro ka na sa Barangay Hall. Kapag naaprubahan, magiging verified ang account mo.</p>
  ) : (
    <p className="mb-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800"><b>Hindi naaprubahan ang rehistro mo.</b> {reg.reason} </p>
  );
}

function VerificationCard() {
  const { isStaff, isVerified, verification } = useAuth();
  if (isStaff) return null;
  if (isVerified) {
    return (
      <Card className="mb-3 flex items-center gap-3">
        <BadgeCheck className="h-8 w-8 shrink-0 text-blue-600" />
        <div><p className="font-bold">Verified na residente</p><p className="text-xs text-gray-500">Bukas sa iyo ang lahat ng features.</p></div>
      </Card>
    );
  }
  if (verification?.status === "pending") {
    return (
      <Card className="mb-3 flex items-center gap-3 bg-gold-light">
        <Clock className="h-8 w-8 shrink-0 text-yellow-700" />
        <div className="flex-1"><p className="font-bold">Sinusuri pa ang selfie mo</p><p className="text-xs text-yellow-900">Karaniwang 1 araw. Magagamit mo na ang Emergency, Board at Ayuda Checker.</p></div>
      </Card>
    );
  }
  return (
    <Card className="mb-3 space-y-2 bg-blue-50">
      <div className="flex items-center gap-3">
        {verification?.status === "rejected" ? <XCircle className="h-8 w-8 shrink-0 text-red-600" /> : <BadgeCheck className="h-8 w-8 shrink-0 text-blue-600" />}
        <div>
          <p className="font-bold">{verification?.status === "rejected" ? "Kailangang ulitin ang selfie" : "I-verify ang account mo"}</p>
          <p className="text-xs text-gray-600">{verification?.status === "rejected" ? verification.reason : "Para makapagbenta, mag-post ng trabaho, mag-book ng clearance at bumoto."}</p>
        </div>
      </div>
      <LinkButton href="/verify" full>{verification?.status === "rejected" ? "Kumuha ulit ng selfie" : "Mag-selfie para ma-verify"}</LinkButton>
    </Card>
  );
}

/** Deletes the account and personal data (selfie, household, profile). Requires re-login for safety. */
function DeleteAccount() {
  const { user, profile, isSuperAdmin } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!user || isSuperAdmin) return null;
  const isPasswordUser = user.providerData.some((p) => p.providerId === "password");

  const run = async () => {
    if (confirmText.trim().toUpperCase() !== "BURAHIN") return setError("I-type ang BURAHIN para kumpirmahin.");
    setBusy(true);
    setError("");
    try {
      // Firebase requires a recent login before deleting an account.
      if (isPasswordUser) await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? "", password));
      else await reauthenticateWithPopup(user, googleProvider);
      logActivity("Account", `Binura ang sariling account (${profile?.fullName ?? ""})`, user.uid);
      await Promise.all(["verifications", "verifiedUsers", "households"].map((c) => deleteDoc(doc(db, c, user.uid)).catch(() => undefined)));
      await releasePhone(profile?.contact ?? "", user.uid);
      await deleteDoc(doc(db, "users", user.uid));
      await user.delete();
      toast("Nabura na ang account mo at ang personal na data mo.");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button onClick={() => setOpen(true)} className="mt-4 w-full text-center text-sm font-semibold text-red-600 underline">Burahin ang account ko</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Burahin ang account">
        <div className="space-y-3 text-sm">
          <p>Mabubura nang <b>permanente</b>: ang profile mo, ang selfie mo, at ang impormasyon ng pamilya mo. Hindi na ito maibabalik.</p>
          <p className="text-gray-500">Mananatili ang mga record na kailangan ng Barangay (hal. mga naibigay na clearance at ang activity log).</p>
          {isPasswordUser && <Input label="Password mo" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />}
          <Input label='I-type ang "BURAHIN"' value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
          <ErrorText>{error}</ErrorText>
          <Button variant="danger" full loading={busy} onClick={run}><Trash2 className="h-4 w-4" /> Burahin nang permanente</Button>
        </div>
      </Modal>
    </>
  );
}

/** Admin-only profile photo: tap the circle to change, small "Alisin" link to remove. */
function AdminPhoto({ uid, name, photo }: { uid: string; name: string; photo?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const save = async (photoURL: string) => {
    setBusy(true);
    try {
      await updateDoc(doc(db, "users", uid), { photoURL });
      logActivity("Account", photoURL ? "Nagpalit ng profile picture" : "Nag-alis ng profile picture");
      toast(photoURL ? "Napalitan ang profile picture." : "Inalis ang profile picture.");
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const onPick = async (file?: File) => {
    if (!file) return;
    try {
      // 200px square JPEG ≈ 10–25KB, safely under the 60KB rule limit.
      await save(await compressToDataUrl(file, 200, 0.75, 55_000, true));
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };

  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      <label className={`relative cursor-pointer ${busy ? "opacity-60" : ""}`} aria-label="Palitan ang profile picture">
        <Avatar name={name} photo={photo} size="h-16 w-16" textClass="text-xl" ring="ring-2 ring-gold" />
        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-gold p-1 text-brand-deep shadow"><Camera className="h-3.5 w-3.5" /></span>
        <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {photo && (
        <button onClick={() => confirm("Alisin ang profile picture?") && save("")} disabled={busy} className="text-[0.7rem] text-white/80 underline">
          Alisin
        </button>
      )}
    </div>
  );
}

function AccountContent() {
  const { user, profile, isAdmin, isStaff, canBotika, isVerified, isSuspended, logout, loading } = useAuth();
  const toast = useToast();

  // A Google login without a profile chooses first (no silent second account).
  const askGoogle = !loading && !!user && !profile && isGoogleOnly(user);

  // Safety net: logged in but users/{uid} missing (e.g. write failed during signup).
  useEffect(() => {
    if (!loading && user && !profile && !isGoogleOnly(user)) {
      ensureUserDoc(user).catch((err) => toast(friendlyError(err), "error"));
    }
  }, [loading, user, profile, toast]);

  // Log a new Google account once its profile is live (logActivity needs the profile).
  useEffect(() => {
    if (!profile) return;
    try {
      const email = sessionStorage.getItem(GOOGLE_CREATED_KEY);
      if (email === null) return;
      sessionStorage.removeItem(GOOGLE_CREATED_KEY);
      logActivity("Account", `Gumawa ng bagong account gamit ang Google${email ? ` (${email})` : ""}`, profile.uid);
    } catch {
      /* storage blocked: nothing to log */
    }
  }, [profile]);

  if (askGoogle && user) return <GoogleNoAccount user={user} />;
  if (!profile) return <Spinner label="Inihahanda ang account..." />;

  return (
    <>
      <Card className="mb-4 flex items-center gap-4 bg-brand text-white">
        {isStaff && user ? (
          <AdminPhoto uid={user.uid} name={profile.fullName} photo={profile.photoURL} />
        ) : (
          <span className="rounded-full bg-gold p-3 text-brand-dark"><UserRound className="h-8 w-8" /></span>
        )}
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{profile.fullName} <VerifiedBadge show={isVerified && !isStaff} className="text-white" /></p>
          <p className="truncate text-white/80">{isContactEmail(user?.email) ? profile.contact : user?.email}</p>
          <p className="text-gold">{profile.purok || "Wala pang purok"} · {roleLabel(profile.role, profile.position)}</p>
        </div>
      </Card>

      {isSuspended && (
        <p className="mb-3 flex items-start gap-2 rounded-2xl bg-red-50 p-3 text-sm text-red-800">
          <Ban className="mt-0.5 h-5 w-5 shrink-0" />
          <span><b>Naka-suspend ang account mo.</b> Hindi ka muna makakapag-post o makakapag-book. Bukas pa rin sa iyo ang Emergency. Makipag-ugnayan sa Barangay Hall.</span>
        </p>
      )}
      <HallStatusBanner />
      <VerificationCard />
      <HelpSetupLink className="mb-3" />

      <div className="mb-2 grid grid-cols-2 gap-2">
        <LinkButton href="/appointment" variant="outline"><CalendarCheck className="h-5 w-5" /> Appointments</LinkButton>
        <LinkButton href="/tindahan/magbenta" variant="outline"><Store className="h-5 w-5" /> Magbenta</LinkButton>
        <LinkButton href="/pamilya" variant="outline"><Users className="h-5 w-5" /> Pamilya ko</LinkButton>
        <LinkButton href="/barangay-id" variant="outline"><IdCard className="h-5 w-5" /> Barangay ID</LinkButton>
      </div>
      {isAdmin && (
        <LinkButton href="/admin" variant="gold" full className="mb-2"><ShieldCheck className="h-5 w-5" /> Admin Dashboard</LinkButton>
      )}
      {canBotika && (
        <LinkButton href="/botika/manage" variant={isAdmin ? "soft" : "gold"} full className="mb-2"><Pill className="h-5 w-5" /> Botika (BHW)</LinkButton>
      )}

      <SectionTitle>Profile Ko</SectionTitle>
      <ProfileForm />
      <MyListings />
      <MyJobs />

      <Button
        variant="danger"
        full
        className="mt-8"
        onClick={async () => {
          await logout();
          toast("Naka-logout ka na.");
        }}
      >
        <LogOut className="h-5 w-5" /> Mag-logout
      </Button>
      <ChangePassword />
      <DeleteAccount />
    </>
  );
}

export default function AccountPage() {
  return (
    <div>
      <PageHeader title="Account" />
      <LoginGate message="Mag-login o mag-register para magkaroon ng account.">
        <AccountContent />
      </LoginGate>

      {/* Available to everyone, even without logging in (e.g. senior citizens). */}
      <SectionTitle>I-install ang app</SectionTitle>
      <InstallAppCard />

      <SectionTitle>Mga Notification</SectionTitle>
      <Card>
        <NotifySettings />
        <SeenSetting />
      </Card>

      <SectionTitle>Wika / Language</SectionTitle>
      <Card className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-600">Piliin ang wika ng site. Para sa phone na ito lang. Choose the site language (this phone only).</p>
        <LanguageToggle />
      </Card>

      <SectionTitle>Itsura ng website</SectionTitle>
      <Card>
        <LookSetting />
        <p className="mt-2 text-xs text-gray-500">Para sa phone na ito lang. Piliin ang “Klasiko” kung mas gusto mo ang maliwanag.</p>
      </Card>

      <SectionTitle>Laki ng text (Aa)</SectionTitle>
      <Card>
        <TextSizeSetting />
        <p className="mt-2 text-xs text-gray-500">Para sa phone na ito lang. Piliin ang “Malaki” kung nahihirapang magbasa.</p>
      </Card>
    </div>
  );
}
