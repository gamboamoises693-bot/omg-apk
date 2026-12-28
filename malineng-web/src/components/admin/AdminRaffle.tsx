"use client";

import { useEffect, useMemo, useState } from "react";
import { Timestamp, collection, doc, getCountFromServer, getDoc, getDocs, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { Dices, Plus, X } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { logActivity } from "@/lib/activity";
import { friendlyError } from "@/lib/format";
import { verifiedSetRef } from "@/lib/verified";
import {
  CODE_RE,
  DEFAULT_MIN_AGE,
  DEFAULT_RESERVES,
  DEFAULT_START_ISO,
  MAX_RESERVES,
  MAX_ROUNDS,
  MAX_WINNERS,
  formatWhen,
  maskName,
  minAgeOf,
  newCode,
  normalizeEntryCode,
  oldEnough,
  fairShuffle as shuffle,
  roundsOf,
  useNow,
  useRaffle,
  type RaffleEntry,
  type RaffleRoundCfg,
} from "@/lib/raffle";
import { Button, Card, Input, Spinner } from "@/components/ui";
import { AdminRaffleReset } from "@/components/admin/AdminRaffleReset";
import { AdminRafflePractice } from "@/components/admin/AdminRafflePractice";
import { AdminRaffleDuplicates } from "@/components/admin/AdminRaffleDuplicates";
import { useToast } from "@/components/Toast";

interface Person {
  uid: string;
  code: string;
  name: string;
  purok: string;
}
interface Winner extends Person {
  prize: string;
}
interface RoundDoc {
  round: number;
  winners: Winner[];
  winnerCodes: string[];
  reserves: Person[];
  total: number;
  cursor: number;
  log?: { at: string; by: string; note: string }[];
}

/** datetime-local value (in the device's time zone) from a Timestamp, or a fallback. */
function toInput(ts?: Timestamp, fallbackIso?: string): string {
  const d = ts ? ts.toDate() : fallbackIso ? new Date(fallbackIso) : null;
  if (!d) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const blankRounds = (): RaffleRoundCfg[] => [{ name: "MAJOR PRIZE", type: "maj", prizes: [""] }];

/** Developer: set up the rounds, add missing verified people, draw round by round, replace a winner who does not claim. */
/**
 * drawOnly: the Secretary's "Raffle: Bunutan" section. Only the draw (and the practice) is shown;
 * setup, entries, codes, replacing a winner and reset stay with the Developer.
 */
export function AdminRaffle({ drawOnly = false }: { drawOnly?: boolean } = {}) {
  const { user } = useAuth();
  const toast = useToast();
  const { config, rounds: publicRounds, claims, loaded } = useRaffle();
  const now = useNow(1000);
  const [startAt, setStartAt] = useState(toInput(undefined, DEFAULT_START_ISO));
  const [cutoffAt, setCutoffAt] = useState("");
  const [drawAt, setDrawAt] = useState("");
  const [rounds, setRounds] = useState<RaffleRoundCfg[]>(blankRounds());
  const [onePer, setOnePer] = useState(true);
  const [minAge, setMinAge] = useState(DEFAULT_MIN_AGE);
  const [reserves, setReserves] = useState(DEFAULT_RESERVES);
  const [loadedForm, setLoadedForm] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [docs, setDocs] = useState<RoundDoc[]>([]);
  const [reel, setReel] = useState("");
  const [note, setNote] = useState("");
  const [slot, setSlot] = useState<{ round: number; i: number } | null>(null);
  // Manual draw: the people still in the draw (not won, old enough) and the pick for each prize of the next round.
  const [remaining, setRemaining] = useState<RaffleEntry[] | null>(null);
  const [manualPick, setManualPick] = useState<string[]>([]);

  // Fill the form once from what is saved.
  useEffect(() => {
    if (!loaded || loadedForm) return;
    setStartAt(toInput(config?.startAt, DEFAULT_START_ISO));
    setCutoffAt(toInput(config?.cutoffAt));
    setDrawAt(toInput(config?.drawAt));
    const saved = roundsOf(config);
    setRounds(saved.length ? saved : blankRounds());
    setOnePer(config?.onePerPerson !== false);
    setMinAge(minAgeOf(config));
    setReserves(Math.min(MAX_RESERVES, Math.max(0, config?.reservesPerRound ?? DEFAULT_RESERVES)));
    setLoadedForm(true);
  }, [loaded, loadedForm, config]);

  const refresh = async () => {
    try {
      // The rounds first and on their own: the draw needs them, the count is only for show.
      const snap = await getDocs(collection(db, "raffleRounds"));
      setDocs(snap.docs.map((d) => d.data() as RoundDoc).sort((a, b) => a.round - b.round));
      getCountFromServer(collection(db, "raffleEntries")).then((c) => setCount(c.data().count)).catch(() => {});
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicRounds.length, publicRounds.map((r) => r.reservesLeft).join(",")]);

  const savedRounds = useMemo(() => roundsOf(config), [config]);
  if (!loaded) return <Spinner />;

  const drawn = publicRounds.length;
  const done = savedRounds.length > 0 && drawn >= savedRounds.length;
  const cutoffMs = config?.cutoffAt?.toMillis() ?? Infinity;
  const drawMs = config?.drawAt?.toMillis() ?? Infinity;
  const next = savedRounds[drawn];
  const canDraw = !!config?.enabled && !!next && now >= cutoffMs && now >= drawMs;
  const cleaned = rounds.map((r) => ({ ...r, prizes: r.prizes.map((p) => p.trim()).filter(Boolean) })).filter((r) => r.prizes.length > 0);
  const locked = drawn > 0;

  const patchRound = (i: number, patch: Partial<RaffleRoundCfg>) => setRounds((list) => list.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  const save = async () => {
    if (!startAt || !cutoffAt || !drawAt) return toast("Ilagay ang simula, cutoff at oras ng bunutan.", "error");
    if (cleaned.length === 0) return toast("Maglagay ng kahit isang premyo.", "error");
    const s = new Date(startAt).getTime();
    const c = new Date(cutoffAt).getTime();
    const d = new Date(drawAt).getTime();
    if (!(s < c)) return toast("Dapat mas maaga ang simula kaysa sa cutoff.", "error");
    if (!(c <= d)) return toast("Ang bunutan ay dapat pagkatapos o kasabay ng cutoff.", "error");
    if (locked) return toast("Nasimulan na ang bunutan. Hindi na mababago ang setup.", "error");
    setBusy("save");
    try {
      // merge: the on/off switch above is saved on its own and must not be overwritten here.
      await setDoc(doc(db, "settings", "raffle"), {
        startAt: Timestamp.fromMillis(s),
        cutoffAt: Timestamp.fromMillis(c),
        drawAt: Timestamp.fromMillis(d),
        rounds: cleaned.slice(0, MAX_ROUNDS).map((r, i, all) => ({
          name: (i === all.length - 1 ? "MAJOR PRIZE" : r.name.trim() || `Raffle ${i + 1}`).slice(0, 60),
          type: i === all.length - 1 ? "maj" : "min",
          prizes: r.prizes.slice(0, MAX_WINNERS).map((p) => p.slice(0, 120)),
        })),
        onePerPerson: onePer,
        minAge,
        reservesPerRound: reserves,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      logActivity("Raffle", `Na-save ang setup ng raffle (${cleaned.length} round)`);
      toast("Na-save ang setup ng raffle.");
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /** Shows or hides the raffle for everyone. Works at any time, also after the draw; nothing is deleted. */
  const setVisible = async (next: boolean) => {
    setBusy("visible");
    try {
      await setDoc(doc(db, "settings", "raffle"), { enabled: next, updatedAt: serverTimestamp() }, { merge: true });
      logActivity("Raffle", next ? "Ipinakita ang raffle sa lahat" : "Itinago ang raffle");
      toast(next ? "Nakikita na ng lahat ang raffle." : "Nakatago na ang raffle.");
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /** Verified residents (not staff, not suspended) who have no entry yet. */
  const findMissing = async (): Promise<{ uid: string; fullName: string; purok: string }[]> => {
    const [setSnap, entrySnap] = await Promise.all([getDoc(verifiedSetRef()), getDocs(collection(db, "raffleEntries"))]);
    const have = new Set(entrySnap.docs.map((d) => d.id));
    const uids = ((setSnap.data()?.uids as string[] | undefined) ?? []).filter((u) => !have.has(u));
    const out: { uid: string; fullName: string; purok: string }[] = [];
    for (const uid of uids) {
      const data = (await getDoc(doc(db, "users", uid))).data();
      if (!data || data.role !== "resident" || data.suspended === true) continue;
      // Too young on the draw day, or no birthday yet: no entry.
      if (!oldEnough(String(data.birthday ?? ""), config)) continue;
      out.push({ uid, fullName: String(data.fullName ?? "").slice(0, 120) || "Residente", purok: String(data.purok ?? "").slice(0, 40) });
    }
    return out;
  };

  /** Every code in use (entries and the code registry), so a new code is never one that is taken. */
  const allCodes = async () => {
    const [entries, reg] = await Promise.all([getDocs(collection(db, "raffleEntries")), getDocs(collection(db, "raffleCodes"))]);
    return { entries, reg, used: new Set<string>([...entries.docs.map((d) => String(d.data().code ?? "")), ...reg.docs.map((d) => d.id)]) };
  };

  /**
   * Makes every entry hold its own code in the form MG-########: entries with an old-style code get a new one, entries whose code
   * is shared with another entry get a new one, and every code is written to the registry (raffleCodes) that stops a second
   * claim on the same code. Only before the draw (the rules also check this).
   */
  const [oldCodes, setOldCodes] = useState<number | null>(null);
  const renewCodes = async () => {
    if (locked) return toast("Nasimulan na ang bunutan. Hindi na mababago ang mga code.", "error");
    setBusy("codes");
    try {
      const { entries, reg, used } = await allCodes();
      const owner = new Map(reg.docs.map((d) => [d.id, String(d.data().uid)]));
      const taken = new Map<string, string>(); // code -> uid, for the entries handled so far
      const plan: { ref: ReturnType<typeof doc>; uid: string; oldCode: string; code: string; change: boolean }[] = [];
      for (const d of entries.docs) {
        const uid = d.id;
        const c = String(d.data().code ?? "");
        const fine = CODE_RE.test(c) && !taken.has(c) && (owner.get(c) === uid || !owner.has(c));
        let code = c;
        if (!fine) {
          code = newCode();
          while (used.has(code)) code = newCode();
          used.add(code);
        }
        taken.set(code, uid);
        // Already correct and registered: nothing to do.
        if (fine && owner.get(c) === uid) continue;
        plan.push({ ref: d.ref, uid, oldCode: c, code, change: code !== c });
      }
      if (plan.length === 0) {
        setOldCodes(0);
        toast("Maayos na ang lahat ng code: MG-######## at walang doble.");
        return;
      }
      const changing = plan.filter((p) => p.change).length;
      if (!confirm(`${plan.length} entry ang aayusin: ${changing} ang papalitan ng bagong code (MG-########) at ${plan.length - changing} ang ire-rehistro lang. Mapapalitan ang code na nakikita nila sa Home.`)) return;
      let batch = writeBatch(db);
      let ops = 0;
      for (const p of plan) {
        if (p.change) batch.update(p.ref, { code: p.code });
        batch.set(doc(db, "raffleCodes", p.code), { uid: p.uid, createdAt: serverTimestamp() });
        if (p.change && owner.get(p.oldCode) === p.uid) batch.delete(doc(db, "raffleCodes", p.oldCode));
        ops += 3;
        if (ops >= 450) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
      if (ops > 0) await batch.commit();
      logActivity("Raffle", `Inayos ang code ng ${plan.length} entry (${changing} pinalitan, MG-########)`);
      setOldCodes(0);
      toast(`Naayos ang ${plan.length} entry.`);
      refresh();
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /** Shows how many verified residents have no entry yet, before anything is added. */
  const [missing, setMissing] = useState<{ uid: string; fullName: string; purok: string }[] | null>(null);
  const countMissing = async () => {
    setBusy("count");
    try {
      setMissing(await findMissing());
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /** Adds an entry for every verified resident who has none yet (people who never opened the app). */
  const sync = async () => {
    if (!confirm("Magdagdag ng entry sa lahat ng verified na wala pang entry? Hindi isasama ang admin at suspended.")) return;
    setBusy("sync");
    try {
      const list = await findMissing();
      const { used } = await allCodes();
      let added = 0;
      let batch = writeBatch(db);
      let inBatch = 0;
      for (const m of list) {
        let code = newCode();
        while (used.has(code)) code = newCode();
        used.add(code);
        batch.set(doc(db, "raffleEntries", m.uid), { uid: m.uid, code, name: m.fullName, purok: m.purok, createdAt: serverTimestamp() });
        batch.set(doc(db, "raffleCodes", code), { uid: m.uid, createdAt: serverTimestamp() });
        added++;
        inBatch += 2;
        if (inBatch >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          inBatch = 0;
        }
      }
      if (inBatch > 0) await batch.commit();
      logActivity("Raffle", `Nagdagdag ng ${added} entry para sa mga verified`);
      toast(added ? `Nagdagdag ng ${added} entry.` : "Wala nang kailangang idagdag.");
      setMissing(null);
      refresh();
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /** Draws the next round from the entries that have not won or been drawn as a reserve yet. */
  /** Manual draw: load who is still in the draw (the same rules as the draw: not won yet, old enough). */
  const loadRemaining = async () => {
    setBusy("remaining");
    try {
      const roundSnap = await getDocs(collection(db, "raffleRounds"));
      if (roundSnap.metadata.fromCache || roundSnap.size !== drawn) throw new Error(`Hindi nabasa nang buo ang mga naunang round (${roundSnap.size} sa ${drawn}). Subukan ulit mamaya.`);
      const out = new Set(config?.onePerPerson !== false ? roundSnap.docs.flatMap((d) => (d.data() as RoundDoc).winners.map((w) => w.code)) : []);
      const all = (await getDocs(collection(db, "raffleEntries"))).docs.map((d) => d.data() as RaffleEntry).filter((e) => !out.has(e.code));
      const ages = await Promise.all(all.map((e) => getDoc(doc(db, "users", e.uid)).then((x) => String(x.data()?.birthday ?? "")).catch(() => "")));
      setRemaining(all.filter((_, i) => oldEnough(ages[i], config)).sort((a, b) => a.name.localeCompare(b.name)));
      setManualPick([]);
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /**
   * Draws the next round. With `manual`, the barangay drew by hand (e.g. from a tambiolo) and typed the entry
   * codes: the same checks run (entry exists, has not won, old enough), nothing is random and there are no reserves.
   */
  const draw = async (manual?: string[]) => {
    if (!user || !next) return;
    const n = next.prizes.length;
    if (manual && manual.length !== n) return toast(`Ilagay ang ${n} entry code para sa round na ito.`, "error");
    if (!manual && !confirm(`Bunutin ang ${next.type === "maj" ? "MAJOR PRIZE" : next.name} (${n} mananalo)? Isang beses lang ito at hindi na mababago ang resulta.`)) return;
    setBusy("draw");
    try {
      // Read the drawn rounds again, from the server, right now. Root cause of a double win: the list kept on
      // the page was empty (the page had just opened, or a read failed), so no earlier winner was left out.
      // Never draw unless every earlier round was read.
      const roundSnap = await getDocs(collection(db, "raffleRounds"));
      const prior = roundSnap.docs.map((d) => d.data() as RoundDoc).sort((a, b) => a.round - b.round);
      if (roundSnap.metadata.fromCache || prior.length !== drawn || prior.some((d, i) => d.round !== i + 1)) {
        throw new Error(`Hindi nabasa nang buo ang mga naunang round (${prior.length} sa ${drawn}). Hindi itinuloy ang bunutan. Subukan ulit mamaya o i-refresh ang page.`);
      }
      setDocs(prior);
      const snap = await getDocs(collection(db, "raffleEntries"));
      const allEntries = snap.docs.map((d) => d.data() as RaffleEntry);
      let entries = [...allEntries];
      // Earlier WINNERS are out of the later rounds (one win per person). Reserves stay in: taking them out too
      // used up 1 + reserves entries per round, so a long raffle ran out of people before the major prize.
      // A reserve who wins a later round is skipped if their earlier round ever needs a replacement.
      if (config?.onePerPerson !== false) {
        const out = new Set(prior.flatMap((d) => d.winners.map((w) => w.code)));
        entries = entries.filter((e) => !out.has(e.code));
      }
      // Too young on the draw day (or no birthday): out, even if the entry was made before the age limit.
      const ages = await Promise.all(entries.map((e) => getDoc(doc(db, "users", e.uid)).then((s) => String(s.data()?.birthday ?? "")).catch(() => "")));
      const tooYoung = entries.filter((_, i) => !oldEnough(ages[i], config));
      entries = entries.filter((_, i) => oldEnough(ages[i], config));
      if (!manual && tooYoung.length > 0 && !confirm(`${tooYoung.length} entry ang hindi isasama: wala pang ${minAgeOf(config)} taong gulang o walang birthday (${tooYoung.slice(0, 6).map((e) => maskName(e.name)).join(", ")}${tooYoung.length > 6 ? ", …" : ""}). Ituloy ang bunutan?`)) return;
      if (entries.length < n) throw new Error(`Kulang ang entries (${entries.length}) para sa ${n} mananalo.`);
      let picked: RaffleEntry[];
      if (manual) {
        const wonIn = new Map(prior.flatMap((d) => d.winners.map((w) => [w.code, d.round] as const)));
        picked = manual.map((raw) => {
          const code = normalizeEntryCode(raw);
          const ok = entries.find((e) => e.code === code);
          if (ok) return ok;
          if (!allEntries.some((e) => e.code === code)) throw new Error(`Walang entry na ${code}. Tingnan ulit ang code.`);
          if (wonIn.has(code)) throw new Error(`Nanalo na si ${code} sa Round ${wonIn.get(code)}. Bumunot ng iba.`);
          throw new Error(`Hindi kasali si ${code}: wala pang ${minAgeOf(config)} taong gulang o walang birthday. Bumunot ng iba.`);
        });
        if (new Set(picked.map((e) => e.code)).size !== picked.length) throw new Error("Pareho ang dalawang code. Bumunot ng iba.");
        if (!confirm(`Manual na bunot, ${next.type === "maj" ? "MAJOR PRIZE" : next.name}:\n${picked.map((e, i) => `${next.prizes[i]}: ${maskName(e.name)} (${e.purok || "—"}) ${e.code}`).join("\n")}\n\nTama ba? Hindi na ito mababago.`)) return;
      } else {
        const names = entries.map((e) => maskName(e.name));
        const roll = setInterval(() => setReel(names[Math.floor(Math.random() * names.length)]), 70);
        await new Promise((r) => setTimeout(r, 2200));
        clearInterval(roll);
        picked = shuffle(entries);
      }
      const person = (e: RaffleEntry): Person => ({ uid: e.uid, code: e.code, name: e.name, purok: e.purok });
      const winners: Winner[] = picked.slice(0, n).map((e, i) => ({ ...person(e), prize: next.prizes[i] }));
      const reserveList: Person[] = manual ? [] : picked.slice(n, n + Math.min(MAX_RESERVES, Math.max(0, config?.reservesPerRound ?? DEFAULT_RESERVES))).map(person);
      const roundNo = drawn + 1;
      const batch = writeBatch(db);
      batch.set(doc(db, "raffleRounds", String(roundNo)), {
        round: roundNo,
        winners,
        winnerCodes: winners.map((w) => w.code),
        reserves: reserveList,
        total: entries.length,
        drawnAt: serverTimestamp(),
        drawnBy: user.uid,
        cursor: 0,
        log: [],
        ...(manual ? { manual: true } : {}),
      });
      batch.set(doc(db, "rafflePublicRounds", String(roundNo)), {
        round: roundNo,
        name: next.name,
        type: next.type,
        winners: winners.map((w) => ({ label: maskName(w.name), purok: w.purok, code: w.code, prize: w.prize })),
        total: entries.length,
        reservesLeft: reserveList.length,
        drawnAt: serverTimestamp(),
        ...(manual ? { manual: true } : {}),
      });
      await batch.commit();
      setReel(winners.map((w) => maskName(w.name)).join(" · "));
      logActivity("Raffle", `Natapos ang ${manual ? "manual na " : ""}bunutan ng round ${roundNo}: ${winners.length} mananalo, ${reserveList.length} reserba (${entries.length} entries)`);
      toast(`Tapos na ang round ${roundNo}! Makikita na ito ng lahat.`);
      setRemaining(null);
      setManualPick([]);
      refresh();
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /** A winner did not claim: the next reserve of that round takes the prize (reason in the log). */
  const replace = async () => {
    if (!slot || !user) return;
    const rd = docs.find((d) => d.round === slot.round);
    const pub = publicRounds.find((r) => r.round === slot.round);
    if (!rd || !pub) return;
    if (!note.trim()) return toast("Isulat muna ang dahilan.", "error");
    // One win per person: skip a reserve who already won (or now holds) a prize in another round.
    const wonElsewhere = new Set(config?.onePerPerson !== false ? docs.filter((d) => d.round !== rd.round).flatMap((d) => d.winners.map((w) => w.code)) : []);
    let pick = rd.cursor;
    while (pick < rd.reserves.length && wonElsewhere.has(rd.reserves[pick].code)) pick += 1;
    const nextReserve = rd.reserves[pick];
    if (!nextReserve) return toast("Wala nang reserbang puwede sa round na ito (nanalo na sa ibang round ang natitira).", "error");
    const skipped = pick - rd.cursor;
    const newCursor = pick + 1;
    const old = rd.winners[slot.i];
    if (!confirm(`Hindi nakuha ni ${maskName(old.name)} ang premyo? Papalitan siya ni ${maskName(nextReserve.name)}.${skipped ? ` (Nilaktawan ang ${skipped} reserbang nanalo na sa ibang round.)` : ""}`)) return;
    setBusy("next");
    try {
      const winners = rd.winners.map((w, i) => (i === slot.i ? { ...nextReserve, prize: w.prize } : w));
      const batch = writeBatch(db);
      batch.update(doc(db, "raffleRounds", String(rd.round)), {
        winners,
        winnerCodes: winners.map((w) => w.code),
        cursor: newCursor,
        log: [...(rd.log ?? []), { at: new Date().toISOString(), by: user.uid, note: `${maskName(old.name)} → ${maskName(nextReserve.name)}${skipped ? ` (nilaktawan ${skipped}: nanalo na)` : ""}: ${note.trim().slice(0, 120)}` }],
      });
      batch.update(doc(db, "rafflePublicRounds", String(rd.round)), {
        winners: winners.map((w) => ({ label: maskName(w.name), purok: w.purok, code: w.code, prize: w.prize })),
        reservesLeft: Math.max(0, rd.reserves.length - newCursor),
      });
      await batch.commit();
      logActivity("Raffle", `Round ${rd.round}: napalitan ang mananalo ${maskName(old.name)} → ${maskName(nextReserve.name)} (${note.trim()})`);
      setNote("");
      setSlot(null);
      toast("Napalitan na ng reserba.");
      refresh();
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /**
   * Developer: take back the LAST drawn round (e.g. a person won twice), so it can be drawn again.
   * Only when nobody of that round got the prize yet. Logged with the reason.
   */
  const voidLast = async (rd: RoundDoc) => {
    if (!user || rd.round !== drawn) return;
    if (rd.winners.some((w) => claims[`${rd.round}_${w.code}`])) return toast("May nakakuha na ng premyo sa round na ito, kaya hindi na ito mababawi.", "error");
    const reason = prompt(`Bakit babawiin ang Round ${rd.round}? (hal. nanalo na siya sa ibang round)`)?.trim();
    if (!reason) return;
    if (!confirm(`Babawiin ang Round ${rd.round} (${rd.winners.map((w) => maskName(w.name)).join(", ")}) at bubunutin ulit. Ituloy?`)) return;
    setBusy("void");
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, "rafflePublicRounds", String(rd.round)));
      batch.delete(doc(db, "raffleRounds", String(rd.round)));
      await batch.commit();
      logActivity("Raffle", `Binawi ang Round ${rd.round} (${rd.winners.map((w) => maskName(w.name)).join(", ")}): ${reason.slice(0, 160)}`);
      toast(`Nabawi ang Round ${rd.round}. Puwede na itong bunutin ulit.`);
      setReel("");
      refresh();
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy("");
    }
  };

  /** People who won more than one round (should never happen with one win per person). */
  const doubleWins = (() => {
    if (config?.onePerPerson === false) return [] as { name: string; rounds: number[] }[];
    const by = new Map<string, { name: string; rounds: number[] }>();
    docs.forEach((d) => d.winners.forEach((w) => {
      const e = by.get(w.code) ?? { name: w.name, rounds: [] };
      e.rounds.push(d.round);
      by.set(w.code, e);
    }));
    return [...by.values()].filter((e) => e.rounds.length > 1);
  })();

  /** The reserve who would take over in a round: the next one who has not won another round. */
  const nextReserveName = (rd: RoundDoc): string => {
    const won = new Set(config?.onePerPerson !== false ? docs.filter((d) => d.round !== rd.round).flatMap((d) => d.winners.map((w) => w.code)) : []);
    const r = rd.reserves.slice(rd.cursor).find((x) => !won.has(x.code));
    return r ? maskName(r.name) : "— (wala na)";
  };

  const phaseText = done ? "Tapos na" : drawn > 0 ? `Round ${drawn} ng ${savedRounds.length}` : !config?.enabled ? "Sarado (naka-off)" : now < (config.startAt?.toMillis() ?? 0) ? "Hindi pa nagsisimula" : now < cutoffMs ? "Bukas ang entries" : "Sarado na ang entries";

  return (
    <div className="space-y-3">
      {drawOnly ? (
        <p className="rounded-2xl bg-brand-deep p-3 text-sm text-white">
          <b className="text-gold">Bunutan.</b> Ikaw ang bubunot sa araw ng bunutan. Ang Developer ang may hawak ng setup (petsa, mga round at premyo) at ng pagpalit ng nanalong hindi nag-claim. Random ang pagpili at hindi na mababago ang resulta.
        </p>
      ) : (
        <>
          <p className="rounded-2xl bg-brand-deep p-3 text-sm text-white">
            <b className="text-gold">Developer lang.</b> Ang mga <b>verified na resident</b> ay kusang magkakaroon ng isang entry hanggang sa cutoff. Hindi kasali ang admin at opisyal. Hatiin ang raffle sa mga <b>round</b>: minor muna, at ang <b>major prize</b> ang huli. Ang bilang ng premyo sa round ang bilang ng mananalo.
          </p>

          <Card className="space-y-2">
            <label className="flex items-center justify-between gap-3 font-bold">
              Ipakita ang raffle sa lahat
              <button type="button" role="switch" aria-checked={!!config?.enabled} aria-label="Ipakita ang raffle sa lahat" disabled={busy === "visible"} onClick={() => setVisible(!config?.enabled)} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${config?.enabled ? "bg-brand" : "bg-gray-300"}`}>
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${config?.enabled ? "left-[1.4rem]" : "left-0.5"}`} />
              </button>
            </label>
            <p className="text-xs text-gray-600">
              Para sa espesyal na event lang. <b>I-off</b> para itago ang raffle sa Home at sa pahinang Raffle (walang entry na ibibigay, at hindi mabubunot). Hindi nabubura ang mga entry at resulta, at pwede itong gamitin <b>kahit pagkatapos ng bunutan</b>. <b>I-on</b> para ipakita ulit. Ang raffle ay lalabas lang kapag naka-on at kumpleto ang petsa at mga premyo.
            </p>
          </Card>

          <Card className="space-y-3">
            <h2 className="font-extrabold">Setup ng raffle</h2>
            <Input label="Simula (default Dec 28, 2026)" type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} disabled={locked} />
            <Input label="Cutoff ng entries" type="datetime-local" value={cutoffAt} onChange={(e) => setCutoffAt(e.target.value)} disabled={locked} />
            <Input label="Oras ng bunutan (araw ng cutoff)" type="datetime-local" value={drawAt} onChange={(e) => setDrawAt(e.target.value)} disabled={locked} />

            <label className="flex items-center justify-between gap-3 text-sm font-semibold">
              Isang panalo lang bawat tao
              <button type="button" role="switch" aria-checked={onePer} onClick={() => setOnePer(!onePer)} disabled={locked} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${onePer ? "bg-brand" : "bg-gray-300"}`}>
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${onePer ? "left-[1.4rem]" : "left-0.5"}`} />
              </button>
            </label>
            <label className="flex items-center justify-between gap-3 text-sm font-semibold">
              <span>Pinakabatang edad na kasali<span className="block text-xs font-normal text-gray-500">Edad sa araw ng bunutan. &ldquo;Wala&rdquo; = kahit ilang taon.</span></span>
              <select value={minAge} onChange={(e) => setMinAge(Number(e.target.value))} disabled={locked} className="w-24 rounded-xl border border-gray-200 bg-white px-3 py-2">
                {[0, 18, 19, 21, 60].map((n) => (
                  <option key={n} value={n}>{n === 0 ? "Wala" : `${n}+`}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center justify-between gap-3 text-sm font-semibold">
              Reserba bawat round
              <select value={reserves} onChange={(e) => setReserves(Number(e.target.value))} disabled={locked} className="w-24 rounded-xl border border-gray-200 bg-white px-3 py-2">
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>

            <p className="text-[0.8rem] font-bold text-brand-dark">Mga round ({rounds.length}) · ang huli ay ang MAJOR PRIZE</p>
            {rounds.map((r, i) => {
              const isLast = i === rounds.length - 1;
              return (
                <div key={i} className={`space-y-2 rounded-2xl p-3 ring-1 ${isLast ? "bg-gold-light ring-gold" : "bg-surface ring-gray-200"}`}>
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gold text-sm font-extrabold text-brand-deep">{i + 1}</span>
                    {isLast ? (
                      <b className="flex-1">MAJOR PRIZE</b>
                    ) : (
                      <input value={r.name} onChange={(e) => patchRound(i, { name: e.target.value })} maxLength={60} disabled={locked} aria-label={`Pangalan ng round ${i + 1}`} placeholder={`Raffle ${i + 1}`} className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2" />
                    )}
                    {!isLast && rounds.length > 1 && !locked && (
                      <button type="button" aria-label="Alisin ang round" onClick={() => setRounds((list) => list.filter((_, k) => k !== i))} className="rounded-xl border border-gray-200 bg-white p-2 text-red-700">
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  {r.prizes.map((p, k) => (
                    <div key={k} className="flex items-center gap-2 pl-10">
                      <input
                        value={p}
                        onChange={(e) => patchRound(i, { prizes: r.prizes.map((x, m) => (m === k ? e.target.value : x)) })}
                        maxLength={120}
                        disabled={locked}
                        aria-label={`Premyo ${k + 1} ng round ${i + 1}`}
                        placeholder={isLast ? "hal. ₱10,000 + grocery pack" : "hal. Bigas 5 kilo"}
                        className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2"
                      />
                      {r.prizes.length > 1 && !locked && (
                        <button type="button" aria-label="Alisin ang premyo" onClick={() => patchRound(i, { prizes: r.prizes.filter((_, m) => m !== k) })} className="rounded-xl border border-gray-200 bg-white p-2 text-red-700">
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                  {r.prizes.length < MAX_WINNERS && !locked && (
                    <button type="button" onClick={() => patchRound(i, { prizes: [...r.prizes, ""] })} className="pl-10 text-xs font-bold text-brand underline">+ Dagdag na mananalo sa round na ito</button>
                  )}
                </div>
              );
            })}
            {rounds.length < MAX_ROUNDS && !locked && (
              <Button
                variant="outline"
                full
                onClick={() => setRounds((list) => [...list.slice(0, -1), { name: `Raffle ${list.length}`, type: "min", prizes: [""] }, list[list.length - 1]])}
              >
                <Plus className="h-4 w-4" aria-hidden /> Dagdagan ng round (bago ang major)
              </Button>
            )}
            {locked && <p className="rounded-xl bg-yellow-50 p-2.5 text-xs text-yellow-900">Nasimulan na ang bunutan, kaya hindi na mababago ang setup.</p>}
            <Button full loading={busy === "save"} disabled={locked} onClick={save}>I-save ang setup</Button>
          </Card>
        </>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-white p-3 text-center shadow-card">
          <b className="block text-2xl tabular-nums">{count ?? "…"}</b>
          <span className="text-xs text-gray-500">Entries</span>
        </div>
        <div className="rounded-2xl bg-white p-3 text-center shadow-card">
          <b className="block text-sm">{phaseText}</b>
          <span className="text-xs text-gray-500">Status</span>
        </div>
      </div>
      {!drawOnly && (
        <>
      <Button variant="outline" full loading={busy === "codes"} disabled={locked} onClick={renewCodes}>
        Ayusin ang mga code: MG-######## at walang doble
      </Button>
      {oldCodes === 0 && <p className="text-xs font-semibold text-emerald-700">Lahat ng code ay nasa bagong anyo na.</p>}
      <AdminRaffleDuplicates locked={locked} onChanged={refresh} />
      <Button variant="outline" full loading={busy === "count"} onClick={countMissing}>
        Ilan ang verified na wala pang entry?
      </Button>
      {missing && (
        <div className="rounded-2xl bg-white p-3 text-sm shadow-card">
          <p className="font-extrabold">{missing.length ? `${missing.length} na verified ang wala pang entry` : "Lahat ng verified ay may entry na."}</p>
          {missing.length > 0 && <p className="mt-1 text-xs text-gray-600">{missing.slice(0, 8).map((m) => `${m.fullName} (${m.purok || "walang purok"})`).join(", ")}{missing.length > 8 ? `, at ${missing.length - 8} pa` : ""}.</p>}
        </div>
      )}
      <Button variant="outline" full loading={busy === "sync"} disabled={locked} onClick={sync}>
        Isama ang lahat ng verified na wala pang entry
      </Button>
      <p className="text-xs text-gray-500">Gamitin ito bago ang cutoff o bago ang bunutan para masama pati ang mga verified na hindi nagbukas ng app.</p>
        </>
      )}

      <Card className="space-y-3">
        <h2 className="font-extrabold">Bunutan</h2>
        {!done && !canDraw && (
          <p className="rounded-xl bg-yellow-50 p-2.5 text-sm text-yellow-900">
            Hindi pa pwedeng bumunot. {config?.cutoffAt ? `Hintayin ang cutoff (${formatWhen(config.cutoffAt)}) at ang oras ng bunutan (${formatWhen(config.drawAt)}), at siguraduhing naka-on at naka-save ang setup.` : "I-save muna ang setup."}
          </p>
        )}
        <div className="flex min-h-[5rem] flex-col items-center justify-center rounded-2xl bg-brand-deep px-3 py-5 text-center text-2xl font-black text-gold">
          {reel || (done ? "🎉 Tapos na ang lahat ng round" : "— — —")}
          <span className="mt-1 text-xs font-semibold text-white/75">{next ? `Susunod: ${next.type === "maj" ? "MAJOR PRIZE" : next.name} · ${next.prizes.length} mananalo` : `${count ?? 0} entries`}</span>
        </div>
        {next && (
          <Button variant="primary" full loading={busy === "draw"} disabled={!canDraw} onClick={() => draw()}>
            <Dices className="h-5 w-5" aria-hidden /> Bunutin ang {next.type === "maj" ? "MAJOR PRIZE" : next.name}
          </Button>
        )}
        <p className="text-xs text-gray-500">Isa-isang bubunutin ang bawat round. Random ang pagpili at makikita agad ng lahat ang nanalo. Naitala ang oras at resulta at hindi na mababago.</p>
        {next && (
          <div className="space-y-2 rounded-2xl bg-surface p-3">
            <p className="font-bold">Manual na bunot</p>
            <p className="text-xs text-gray-600">Kung kayo ang bubunot (hal. sa tambiolo o papel): piliin ang nabunot mula sa <b>mga natitira lang</b> (hindi pa nanalo at kasali sa edad). Walang reserba sa manual na round.</p>
            {remaining === null ? (
              <Button variant="outline" full loading={busy === "remaining"} disabled={!canDraw} onClick={loadRemaining}>
                Ipakita ang mga natitira ({next.type === "maj" ? "MAJOR PRIZE" : next.name})
              </Button>
            ) : (
              <>
                <p className="text-sm font-semibold">{remaining.length} ang natitira</p>
                {next.prizes.map((prize, i) => (
                  <label key={i} className="block text-sm font-semibold">
                    {prize}
                    <select
                      value={manualPick[i] ?? ""}
                      onChange={(e) => setManualPick((list) => { const copy = [...list]; copy[i] = e.target.value; return copy; })}
                      className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5"
                    >
                      <option value="">Piliin ang nabunot…</option>
                      {remaining.filter((e) => e.code === manualPick[i] || !manualPick.includes(e.code)).map((e) => (
                        <option key={e.code} value={e.code}>{e.name} · {e.purok || "—"} · {e.code}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => { setRemaining(null); setManualPick([]); }}>Kanselahin</Button>
                  <Button loading={busy === "draw"} disabled={!canDraw || next.prizes.some((_, i) => !manualPick[i])} onClick={() => draw(manualPick)}>I-save ang nabunot</Button>
                </div>
              </>
            )}
          </div>
        )}
      </Card>

      <AdminRafflePractice rounds={cleaned.length ? cleaned : savedRounds} onePerPerson={onePer} reserves={reserves} />

      {!drawOnly && doubleWins.length > 0 && (
        <div className="rounded-2xl bg-red-50 p-3 text-sm text-red-900">
          <b>Doble ang panalo:</b> {doubleWins.map((d) => `${maskName(d.name)} (Round ${d.rounds.join(", ")})`).join("; ")}. Bawiin ang huling round gamit ang &ldquo;Bawiin at bunutin ulit&rdquo; sa card nito, isa-isa mula sa pinakahuli, tapos bunutin ulit.
        </div>
      )}
      {docs.map((rd) => {
        const pub = publicRounds.find((r) => r.round === rd.round);
        const cfg = savedRounds[rd.round - 1];
        return (
          <Card key={rd.round} className="space-y-2">
            <h2 className="font-extrabold">Round {rd.round}: {cfg?.type === "maj" ? "MAJOR PRIZE" : cfg?.name}</h2>
            {!drawOnly && rd.round === drawn && (
              <Button variant="outline" full loading={busy === "void"} onClick={() => voidLast(rd)}>
                Bawiin at bunutin ulit ang round na ito
              </Button>
            )}
            <ol className="space-y-1.5 text-sm">
              {rd.winners.map((w, i) => {
                const got = claims[`${rd.round}_${w.code}`];
                return (
                  <li key={`${w.uid}-${i}`} className="rounded-xl bg-gold-light px-3 py-2">
                    <b>{w.prize}</b>
                    <span className="block">{w.name} · {w.purok || "—"} · {w.code}</span>
                    {got ? (
                      <span className="text-xs font-bold text-green-800">✓ Nakuha na ({got.claimedByName})</span>
                    ) : (
                      !drawOnly && rd.cursor < rd.reserves.length && (
                        <button type="button" onClick={() => setSlot(slot?.round === rd.round && slot.i === i ? null : { round: rd.round, i })} className="mt-1 text-xs font-bold text-red-700 underline">
                          {slot?.round === rd.round && slot.i === i ? "Huwag nang palitan" : "Hindi nakuha ang premyo"}
                        </button>
                      )
                    )}
                  </li>
                );
              })}
            </ol>
            {slot?.round === rd.round && (
              <div className="space-y-2 rounded-xl bg-red-50 p-3">
                <p className="text-sm">Papalitan ng susunod na reserbang hindi pa nanalo: <b>{nextReserveName(rd)}</b></p>
                <Input label="Dahilan (hal. hindi nakuha ang premyo)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={160} />
                <Button variant="danger" full loading={busy === "next"} onClick={replace}>Palitan ng reserba</Button>
              </div>
            )}
            <p className="text-xs text-gray-600">Reserba ({rd.reserves.length - rd.cursor} natitira): {rd.reserves.map((r, i) => (i < rd.cursor ? `~~${maskName(r.name)}~~` : `${r.name} (${r.code})`)).join(", ") || "wala"}</p>
            {(rd.log ?? []).map((l, i) => (
              <p key={i} className="text-xs text-gray-600">{new Date(l.at).toLocaleString("fil-PH")} · {l.note}</p>
            ))}
            {pub && <p className="text-xs text-gray-500">{pub.total} ang kasali sa round na ito.</p>}
          </Card>
        );
      })}

      {!drawOnly && <AdminRaffleReset onDone={() => { setReel(""); refresh(); }} />}
    </div>
  );
}
