"use client";

import { useEffect, useMemo, useState } from "react";
import { Dices, FlaskConical, RotateCcw } from "lucide-react";
import { fairShuffle, type RaffleRoundCfg } from "@/lib/raffle";
import { Button, Card } from "@/components/ui";

/**
 * Practice draw (dry run) for the Developer.
 * - Runs only in this browser tab: nothing is read from or written to Firestore, residents never see it,
 *   and it is gone when the page is left or "Ulitin" is pressed.
 * - Uses SAMPLE names only (Sample 001, Sample 002, ...), never real entries, so a practice can never
 *   be used to decide who wins the real raffle. The real draw stays fully random.
 * - The Developer may set a sample winner for a slot to practise the flow; those wins are marked "Itinakda".
 */

interface SamplePerson {
  id: number;
  name: string;
  purok: string;
}

interface PracticeWinner {
  person: SamplePerson;
  prize: string;
  /** Picked by the Developer for the practice, not by the shuffle. */
  preset: boolean;
}

interface PracticeRound {
  round: number;
  name: string;
  winners: PracticeWinner[];
  reserves: SamplePerson[];
  total: number;
}

const MIN_PEOPLE = 5;
const MAX_PEOPLE = 500;

function makePeople(n: number): SamplePerson[] {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    name: `Sample ${String(i + 1).padStart(3, "0")}`,
    purok: `Purok ${(i % 7) + 1}`,
  }));
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function AdminRafflePractice({ rounds, onePerPerson, reserves }: { rounds: RaffleRoundCfg[]; onePerPerson: boolean; reserves: number }) {
  const [size, setSize] = useState(60);
  const people = useMemo(() => makePeople(Math.min(MAX_PEOPLE, Math.max(MIN_PEOPLE, size || MIN_PEOPLE))), [size]);
  /** "round-slot" -> sample person id. */
  const [presets, setPresets] = useState<Record<string, number>>({});
  const [results, setResults] = useState<PracticeRound[]>([]);
  const [reel, setReel] = useState("");
  const [rolling, setRolling] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);

  // A new setup or a new number of people starts the practice over.
  const setupKey = JSON.stringify(rounds) + `|${people.length}|${onePerPerson}|${reserves}`;
  useEffect(() => {
    setResults([]);
    setReel("");
    setNotes([]);
  }, [setupKey]);

  const next = rounds[results.length];
  const done = rounds.length > 0 && results.length >= rounds.length;

  const reset = () => {
    setResults([]);
    setReel("");
    setNotes([]);
  };

  const drawNext = async () => {
    if (!next || rolling) return;
    const roundNo = results.length + 1;
    const out = new Set<number>(onePerPerson ? results.flatMap((r) => [...r.winners.map((w) => w.person.id), ...r.reserves.map((p) => p.id)]) : []);
    const pool = people.filter((p) => !out.has(p.id));
    const n = next.prizes.length;
    if (pool.length < n) {
      setNotes((list) => [...list, `Round ${roundNo}: kulang ang kasali (${pool.length}) para sa ${n} mananalo. Dagdagan ang sample na kasali.`]);
      return;
    }

    setRolling(true);
    if (!prefersReducedMotion()) {
      const roll = setInterval(() => setReel(pool[Math.floor(Math.random() * pool.length)].name), 70);
      await new Promise((r) => setTimeout(r, 1800));
      clearInterval(roll);
    }

    const taken = new Set<number>();
    const roundNotes: string[] = [];
    // Slots the Developer set first (only if that sample person is still in the draw).
    const slots: (PracticeWinner | null)[] = next.prizes.map((prize, slot) => {
      const id = presets[`${roundNo}-${slot}`];
      if (!id) return null;
      const person = pool.find((p) => p.id === id);
      if (!person || taken.has(id)) {
        roundNotes.push(`Round ${roundNo}: nanalo na o nabunot na si Sample ${String(id).padStart(3, "0")}, kaya random ang pumalit.`);
        return null;
      }
      taken.add(id);
      return { person, prize, preset: true };
    });
    // The rest is a fair random draw, the same way the real draw picks.
    const shuffled = fairShuffle(pool.filter((p) => !taken.has(p.id)));
    let k = 0;
    const winners = slots.map((w, slot) => w ?? { person: shuffled[k++], prize: next.prizes[slot], preset: false });
    const reserveList = shuffled.slice(k, k + Math.max(0, reserves));

    setResults((list) => [...list, { round: roundNo, name: next.name, winners, reserves: reserveList, total: pool.length }]);
    setReel(winners.map((w) => w.person.name).join(" · "));
    if (roundNotes.length) setNotes((list) => [...list, ...roundNotes]);
    setRolling(false);
  };

  const setPreset = (round: number, slot: number, value: string) =>
    setPresets((m) => {
      const copy = { ...m };
      if (value) copy[`${round}-${slot}`] = Number(value);
      else delete copy[`${round}-${slot}`];
      return copy;
    });

  return (
    <Card className="space-y-3 border-2 border-dashed border-purple-300">
      <div className="flex items-start gap-2">
        <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-purple-700" aria-hidden />
        <div>
          <h2 className="font-extrabold">Practice (dry run)</h2>
          <p className="text-sm text-gray-600">Subukan ang bunutan bago ang totoo.</p>
        </div>
      </div>
      <p className="rounded-xl bg-purple-50 p-2.5 text-sm text-purple-900">
        <b>PRACTICE LANG.</b> Sample na pangalan ang gamit, walang nase-save, at hindi ito makikita ng mga residente. Hindi nito ginagalaw ang totoong entries at bunutan, na laging random.
      </p>

      {rounds.length === 0 ? (
        <p className="text-sm text-gray-600">Maglagay muna ng mga round at premyo sa Setup sa itaas.</p>
      ) : (
        <>
          <label className="flex items-center justify-between gap-3 text-sm font-semibold">
            Ilang sample na kasali
            <input
              type="number"
              inputMode="numeric"
              min={MIN_PEOPLE}
              max={MAX_PEOPLE}
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              disabled={results.length > 0}
              className="w-24 rounded-xl border border-gray-200 bg-white px-3 py-2"
            />
          </label>

          <details className="rounded-xl bg-surface p-2.5 text-sm">
            <summary className="cursor-pointer font-bold">Itakda ang mananalo (practice lang)</summary>
            <p className="mt-1 text-xs text-gray-600">Iwan sa &ldquo;Random&rdquo; kung gusto mong subukan ang totoong random na pagpili.</p>
            <div className="mt-2 space-y-2">
              {rounds.map((r, i) => (
                <div key={i} className="space-y-1">
                  <p className="text-xs font-bold text-brand-dark">Round {i + 1}: {r.type === "maj" ? "MAJOR PRIZE" : r.name}</p>
                  {r.prizes.map((prize, slot) => (
                    <label key={slot} className="flex items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate">{prize}</span>
                      <select
                        value={presets[`${i + 1}-${slot}`] ?? ""}
                        onChange={(e) => setPreset(i + 1, slot, e.target.value)}
                        disabled={results.length > i}
                        className="w-32 rounded-lg border border-gray-200 bg-white px-2 py-1.5"
                        aria-label={`Mananalo ng ${prize} sa round ${i + 1}`}
                      >
                        <option value="">Random</option>
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </details>

          <div className="flex min-h-[5rem] flex-col items-center justify-center rounded-2xl bg-purple-900 px-3 py-5 text-center text-xl font-black text-white">
            {reel || (done ? "Tapos na ang practice" : "— — —")}
            <span className="mt-1 text-xs font-semibold text-white/75">
              {next ? `Susunod: ${next.type === "maj" ? "MAJOR PRIZE" : next.name} · ${next.prizes.length} mananalo` : `${people.length} sample na kasali`}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={reset} disabled={rolling || results.length === 0}>
              <RotateCcw className="h-4 w-4" aria-hidden /> Ulitin
            </Button>
            <Button onClick={drawNext} loading={rolling} disabled={!next}>
              <Dices className="h-4 w-4" aria-hidden /> Bunutin (practice)
            </Button>
          </div>

          {notes.map((n, i) => (
            <p key={i} className="rounded-xl bg-yellow-50 p-2 text-xs text-yellow-900">{n}</p>
          ))}

          {results.map((r) => (
            <div key={r.round} className="space-y-1 rounded-xl bg-surface p-2.5 text-sm">
              <p className="font-bold">Round {r.round}: {r.name} <span className="font-normal text-gray-500">· {r.total} kasali</span></p>
              <ol className="list-decimal space-y-0.5 pl-5">
                {r.winners.map((w, i) => (
                  <li key={i}>
                    {w.person.name} · {w.person.purok} · {w.prize}
                    {w.preset && <span className="ml-1 rounded bg-purple-100 px-1.5 py-0.5 text-[0.7rem] font-bold text-purple-800">Itinakda</span>}
                  </li>
                ))}
              </ol>
              {r.reserves.length > 0 && <p className="text-xs text-gray-500">Reserba: {r.reserves.map((p) => p.name).join(", ")}</p>}
            </div>
          ))}
        </>
      )}
    </Card>
  );
}
