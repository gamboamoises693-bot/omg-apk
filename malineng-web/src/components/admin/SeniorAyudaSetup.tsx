"use client";

import { useState } from "react";
import { doc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { logActivity } from "@/lib/activity";
import { friendlyError } from "@/lib/format";
import { usePuroks } from "@/lib/useSettings";
import type { SeniorAyuda } from "@/lib/seniorAyuda";
import { Button, ErrorText, Input } from "@/components/ui";
import { useToast } from "@/components/Toast";

/** Set up the senior ayuda shown on Home (settings/seniorAyuda). */
export function SeniorAyudaSetup({ cfg, onDone }: { cfg: SeniorAyuda; onDone: () => void }) {
  const toast = useToast();
  const allPuroks = usePuroks();
  const [f, setF] = useState<SeniorAyuda>(cfg);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof SeniorAyuda>(k: K, v: SeniorAyuda[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setError("");
    if (f.show && !f.item.trim()) return setError("Ilagay kung ano ang ibibigay.");
    if (f.show && !f.date) return setError("Ilagay ang petsa.");
    setBusy(true);
    try {
      const data: SeniorAyuda = {
        ...f,
        item: f.item.trim().slice(0, 80),
        place: f.place.trim().slice(0, 80),
        bring: f.bring.trim().slice(0, 80),
      };
      await setDoc(doc(db, "settings", "seniorAyuda"), data);
      logActivity("Sektor", `Ayuda ng senior sa Home: ${data.show ? `naka-on (${data.item}, ${data.date})` : "naka-off"}`);
      toast("Na-save.");
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const chip = (on: boolean) => `min-h-10 rounded-full px-3.5 text-xs font-bold ${on ? "bg-brand text-white" : "bg-gray-100 text-gray-700"}`;

  return (
    <div className="space-y-3">
      <label className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 p-3">
        <span>
          <span className="block font-bold">Ipakita sa Home</span>
          <span className="block text-xs text-gray-600">Optional. Kapag naka-off, walang lalabas sa Home.</span>
        </span>
        <input type="checkbox" checked={f.show} onChange={(e) => set("show", e.target.checked)} className="h-6 w-6 accent-brand" />
      </label>
      <Input label="Ano ang ibibigay" value={f.item} onChange={(e) => set("item", e.target.value)} maxLength={80} placeholder="Grocery package" />
      <Input label="Petsa" type="date" value={f.date} onChange={(e) => set("date", e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <Input label="Simula" type="time" value={f.start} onChange={(e) => set("start", e.target.value)} />
        <Input label="Hanggang" type="time" value={f.end} onChange={(e) => set("end", e.target.value)} />
      </div>
      <Input label="Saan" value={f.place} onChange={(e) => set("place", e.target.value)} maxLength={80} />
      <Input label="Dalhin" value={f.bring} onChange={(e) => set("bring", e.target.value)} maxLength={80} />
      <div>
        <p className="mb-1 text-[0.8rem] font-bold text-brand-dark">Para sa</p>
        <div className="flex flex-wrap gap-1.5">
          {([["", "Lahat ng senior"], ["Lalaki", "Lalaki lang"], ["Babae", "Babae lang"]] as const).map(([v, l]) => (
            <button key={l} type="button" aria-pressed={f.sex === v} onClick={() => set("sex", v)} className={chip(f.sex === v)}>{l}</button>
          ))}
        </div>
        <p className="mb-1 mt-2.5 text-xs text-gray-600">Purok (walang napili = lahat ng purok)</p>
        <div className="flex flex-wrap gap-1.5">
          {allPuroks.map((p) => {
            const on = f.puroks.includes(p);
            return (
              <button key={p} type="button" aria-pressed={on} onClick={() => set("puroks", on ? f.puroks.filter((x) => x !== p) : [...f.puroks, p])} className={chip(on)}>{p}</button>
            );
          })}
        </div>
      </div>
      <label className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 p-3 text-sm">
        Kusang itago sa Home pagkatapos ng petsa
        <input type="checkbox" checked={f.autoHide} onChange={(e) => set("autoHide", e.target.checked)} className="h-6 w-6 accent-brand" />
      </label>
      <ErrorText>{error}</ErrorText>
      <Button full loading={busy} onClick={save}>I-save</Button>
      <p className="text-xs text-gray-600">Sa listahan ng senior, pindutin ang badge na <b>“{f.item || "Ayuda"}: hindi pa”</b> kapag nakatanggap na siya. Hiwalay ito sa pensyon.</p>
    </div>
  );
}
