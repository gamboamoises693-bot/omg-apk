"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { collection, doc, getDoc, getDocs, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";
import { BadgeCheck, Camera, ImageUp, UserCheck } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { compressToDataUrl } from "@/lib/upload";
import { makeFaceThumb } from "@/lib/faceThumb";
import { logActivity } from "@/lib/activity";
import { refreshPublicStatsQuietly } from "@/lib/stats";
import { verifiedSetAdd, verifiedSetRef } from "@/lib/verified";
import { useVerifiedSet } from "@/lib/useVerifiedSet";
import { listLabels, missingDetails } from "@/lib/profileComplete";
import { formatDate, friendlyError } from "@/lib/format";
import { Button, EmptyState, ErrorText, Modal, Spinner } from "@/components/ui";
import { useToast } from "@/components/Toast";

/**
 * Verify a resident in person (no selfie from the resident).
 * An admin with Verification access (or the Developer) sees the person or their valid ID, takes or uploads
 * the photo for the Barangay ID, and verifies the account. The rules require the details to match the profile,
 * and a person registered at the Hall who still waits for the Developer's final approval cannot be verified here.
 */

interface Person {
  uid: string;
  fullName: string;
  purok: string;
  birthday: string;
  contact: string;
  email: string;
}

const toPerson = (uid: string, d: Record<string, unknown>): Person => ({
  uid,
  fullName: String(d.fullName ?? ""),
  purok: String(d.purok ?? ""),
  birthday: String(d.birthday ?? ""),
  contact: String(d.contact ?? ""),
  email: String(d.email ?? ""),
});

/** The form for one person: photo, "I saw them" check, verify. */
export function VerifyInPersonForm({ uid, onDone }: { uid: string; onDone?: () => void }) {
  const { user, profile, isSuperAdmin } = useAuth();
  const toast = useToast();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingHall, setPendingHall] = useState(false);
  const [photo, setPhoto] = useState("");
  const [seen, setSeen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [u, hall] = await Promise.all([
          getDoc(doc(db, "users", uid)),
          getDoc(doc(db, "hallRegistrations", uid)).catch(() => null),
        ]);
        if (!live) return;
        setPerson(u.exists() ? toPerson(uid, u.data()) : null);
        setPendingHall(!!hall?.exists() && hall.data().status === "pending");
      } catch (err) {
        if (live) setError(friendlyError(err));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [uid]);

  const pick = async (file?: File) => {
    if (!file) return;
    setError("");
    try {
      setPhoto(await compressToDataUrl(file, 600, 0.82, 380_000));
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  if (loading) return <Spinner />;
  if (!person) return <ErrorText>{error || "Hindi makita ang account na ito."}</ErrorText>;

  const missing = missingDetails(person);
  const isMe = user?.uid === uid;
  const blocked = (isMe && !isSuperAdmin) || pendingHall || missing.length > 0;

  const verify = async () => {
    if (!user || !profile || !photo || !seen || blocked) return;
    setBusy(true);
    setError("");
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "verifications", uid), {
        uid,
        fullName: person.fullName,
        purok: person.purok,
        birthday: person.birthday,
        contact: person.contact,
        email: person.email,
        selfie: photo,
        status: "verified",
        reason: "",
        inPerson: true,
        submittedAt: serverTimestamp(),
        reviewedBy: user.uid,
        reviewedByName: profile.fullName,
        reviewedAt: serverTimestamp(),
      });
      batch.set(doc(db, "verifiedUsers", uid), { name: person.fullName, verifiedAt: serverTimestamp(), verifiedBy: profile.fullName });
      batch.set(verifiedSetRef(), verifiedSetAdd(uid), { merge: true });
      await batch.commit();
      // The small face in member lists: only the Developer may write it on someone else's profile (best effort).
      if (isSuperAdmin) makeFaceThumb(photo).then((faceThumb) => updateDoc(doc(db, "users", uid), { faceThumb })).catch(() => {});
      refreshPublicStatsQuietly();
      logActivity("Verification", `Nag-verify nang personal kay ${person.fullName} (${person.purok})`, uid);
      toast(`Na-verify si ${person.fullName}.`);
      onDone?.();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-gray-500">Pangalan</dt><dd className="font-semibold">{person.fullName}</dd>
        <dt className="text-gray-500">Purok</dt><dd className="font-semibold">{person.purok || "—"}</dd>
        <dt className="text-gray-500">Birthday</dt><dd className="font-semibold">{person.birthday ? formatDate(person.birthday) : "—"}</dd>
        <dt className="text-gray-500">Contact</dt><dd className="font-semibold">{person.contact || "—"}</dd>
      </dl>

      {isMe && !isSuperAdmin && <p className="rounded-xl bg-yellow-50 p-3 text-sm text-yellow-900">Hindi mo puwedeng i-verify ang sarili mong account. Ang Developer ang magve-verify sa iyo.</p>}
      {pendingHall && <p className="rounded-xl bg-yellow-50 p-3 text-sm text-yellow-900">Naka-rehistro siya sa Hall at hinihintay pa ang final approval ng Developer (Admin → Rehistro sa Hall).</p>}
      {missing.length > 0 && (
        <p className="rounded-xl bg-yellow-50 p-3 text-sm text-yellow-900">
          <b>Kulang ang detalye:</b> {listLabels(missing)}. Ipakumpleto muna sa kanya sa Account bago i-verify.
        </p>
      )}

      {!blocked && (
        <>
          <input ref={camera} type="file" accept="image/*" capture="user" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={gallery} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          {photo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt={`Litrato ni ${person.fullName}`} className="mx-auto h-44 w-36 rounded-2xl object-cover ring-2 ring-gold" />
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => camera.current?.click()}>
              <Camera className="h-4 w-4" aria-hidden /> {photo ? "Kunan ulit" : "Kunan ng litrato"}
            </Button>
            <Button variant="outline" onClick={() => gallery.current?.click()}>
              <ImageUp className="h-4 w-4" aria-hidden /> Mag-upload
            </Button>
          </div>
          <p className="text-xs text-gray-500">Malinaw na litrato ng mukha, patayo. Ito ang lalabas sa Barangay ID niya.</p>
          <label className="flex items-start gap-3 rounded-xl bg-surface p-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-5 w-5" checked={seen} onChange={(e) => setSeen(e.target.checked)} />
            <span>Nakita ko nang personal ang tao o ang valid ID niya, at tugma ang pangalan, edad at purok.</span>
          </label>
          <Button full loading={busy} disabled={!photo || !seen} onClick={verify}>
            <BadgeCheck className="h-4 w-4" aria-hidden /> I-verify
          </Button>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Verification section: pick an unverified resident, then the form above. */
export function VerifyInPersonButton() {
  const [open, setOpen] = useState(false);
  const [people, setPeople] = useState<(Person & { role: string })[] | null>(null);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState("");
  const verified = useVerifiedSet();

  useEffect(() => {
    if (!open || people) return;
    getDocs(collection(db, "users"))
      .then((snap) => setPeople(snap.docs.map((d) => ({ ...toPerson(d.id, d.data()), role: String(d.data().role ?? "resident") }))))
      .catch((err) => setError(friendlyError(err)));
  }, [open, people]);

  const list = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (people ?? [])
      .filter((p) => p.role === "resident" && !verified.has(p.uid) && (!t || `${p.fullName} ${p.purok}`.toLowerCase().includes(t)))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [people, verified, search]);

  const close = () => {
    setOpen(false);
    setPicked(null);
    setSearch("");
  };

  return (
    <>
      <Button variant="outline" full className="mb-3" onClick={() => setOpen(true)}>
        <UserCheck className="h-4 w-4" aria-hidden /> I-verify nang personal (walang selfie)
      </Button>
      <Modal open={open} onClose={close} title={picked ? "I-verify nang personal" : "Piliin ang residente"}>
        {picked ? (
          <div className="space-y-3">
            <VerifyInPersonForm uid={picked} onDone={close} />
            <Button variant="ghost" full onClick={() => setPicked(null)}>Bumalik sa listahan</Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">Para sa residenteng hindi makapag-selfie. Kunan o i-upload mo ang litrato niya, at i-verify kapag nakita mo na siya o ang valid ID niya.</p>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Hanapin ang pangalan o purok..." className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5" aria-label="Hanapin ang residente" />
            <ErrorText>{error}</ErrorText>
            {!people && !error ? (
              <Spinner />
            ) : list.length === 0 ? (
              <EmptyState title="Walang hindi pa verified na tugma" />
            ) : (
              <ul className="max-h-[50vh] divide-y divide-gray-100 overflow-y-auto rounded-2xl bg-white shadow-card">
                {list.map((p) => (
                  <li key={p.uid}>
                    <button onClick={() => setPicked(p.uid)} className="w-full px-3 py-2.5 text-left active:bg-gray-50">
                      <p className="truncate text-sm font-bold">{p.fullName}</p>
                      <p className="truncate text-xs text-gray-500">{p.purok || "Walang purok"}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
