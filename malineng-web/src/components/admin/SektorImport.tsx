"use client";

import { useMemo, useState } from "react";
import { collection, doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { AlertTriangle, FileUp } from "lucide-react";
import { db } from "@/lib/firebase";
import { logActivity } from "@/lib/activity";
import { ageFrom } from "@/lib/age";
import { friendlyError } from "@/lib/format";
import { usePuroks } from "@/lib/useSettings";
import { fullNameOf, readImportFile, type ImportRow } from "@/lib/sektorImport";
import { Button, ErrorText, Select } from "@/components/ui";
import { useToast } from "@/components/Toast";

/** The parts of a registry record this import looks at. */
export interface ExistingMember {
  id: string;
  fullName: string;
  birthday: string;
  idNumber: string;
  sectors: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-zñ0-9]/g, "");

/**
 * Upload the OSCA masterlist (Word table or CSV with LAST NAME, FIRST NAME, MIDDLE NAME, EXT. NAME, OSCA, FSCAP,
 * RRN, BIRTHDATE) into the Senior registry. Shows a preview first. A person already in the registry (same OSCA
 * number, or same name and birthday) is updated instead of added twice.
 */
export function SektorImport({ existing, onDone }: { existing: ExistingMember[]; onDone: () => void }) {
  const toast = useToast();
  const puroks = usePuroks();
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [sex, setSex] = useState("");
  const [purok, setPurok] = useState("");
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pick = async (file?: File) => {
    if (!file) return;
    setError("");
    setRows(null);
    setReading(true);
    try {
      const res = await readImportFile(file);
      if (res.rows.length === 0) throw new Error("Walang nabasang pangalan sa file.");
      setFileName(file.name);
      setRows(res.rows);
      setSex(res.sexGuess);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Hindi mabasa ang file.");
    } finally {
      setReading(false);
    }
  };

  // Match each row to a record already in the registry.
  const plan = useMemo(() => {
    if (!rows) return [];
    const byOsca = new Map(existing.filter((m) => m.idNumber).map((m) => [norm(m.idNumber), m]));
    const byName = new Map(existing.map((m) => [`${norm(m.fullName)}|${m.birthday}`, m]));
    return rows.map((r) => {
      const name = fullNameOf(r);
      const match = (r.osca && byOsca.get(norm(r.osca))) || byName.get(`${norm(name)}|${r.birthday}`) || null;
      const age = ageFrom(r.birthday);
      const warn = !r.birthday ? `Hindi mabasa ang birthday "${r.birthdayRaw || "walang laman"}"` : age !== null && age < 60 ? `${age} taong gulang pa lang` : "";
      return { r, name, match, warn };
    });
  }, [rows, existing]);
  const adds = plan.filter((p) => !p.match).length;
  const updates = plan.length - adds;
  const warnings = plan.filter((p) => p.warn).length;

  const save = async () => {
    if (!rows) return;
    setBusy(true);
    setError("");
    try {
      // Firestore takes up to 500 writes at once; 400 leaves room.
      for (let i = 0; i < plan.length; i += 400) {
        const batch = writeBatch(db);
        for (const { r, name, match } of plan.slice(i, i + 400)) {
          const data = {
            fullName: name.slice(0, 120),
            lastName: r.lastName.slice(0, 60),
            firstName: r.firstName.slice(0, 60),
            middleName: r.middleName.slice(0, 60),
            extName: r.extName.slice(0, 10),
            idNumber: r.osca.slice(0, 60),
            fscap: r.fscap.slice(0, 30),
            rrn: r.rrn.slice(0, 30),
            ...(r.birthday ? { birthday: r.birthday } : {}),
            ...(sex ? { sex } : {}),
          };
          if (match) {
            batch.update(doc(db, "sectorMembers", match.id), {
              ...data,
              sectors: match.sectors.includes("Senior") ? match.sectors : [...match.sectors, "Senior"].slice(0, 3),
              ...(purok ? { purok } : {}),
            });
          } else {
            batch.set(doc(collection(db, "sectorMembers")), {
              birthday: "",
              sex: "",
              ...data,
              purok,
              contact: "",
              sectors: ["Senior"],
              notes: [r.note, r.birthday ? "" : `Birthday sa file: ${r.birthdayRaw || "wala"}`].filter(Boolean).join(" · ").slice(0, 200),
              userId: "",
              pension: {},
              createdAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }
      logActivity("Sektor", `Nag-import ng senior mula sa ${fileName}: ${adds} bago, ${updates} na-update${sex ? ` (${sex})` : ""}`);
      toast(`Na-import: ${adds} bago, ${updates} na-update.`);
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">
        I-upload ang listahan ng OSCA (Word <b>.docx</b> o <b>CSV</b>) na may mga column na <b>LAST NAME, FIRST NAME, MIDDLE NAME, EXT. NAME, OSCA, FSCAP, RRN, BIRTHDATE</b>.
      </p>
      <label className={`flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-300 bg-white px-3 text-sm font-bold text-brand ${reading ? "opacity-60" : ""}`}>
        <FileUp className="h-5 w-5" aria-hidden /> {reading ? "Binabasa..." : fileName ? `Ibang file (${fileName})` : "Pumili ng file"}
        <input type="file" accept=".docx,.csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/csv" hidden disabled={reading || busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>

      {rows && (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-emerald-50 p-2"><p className="text-lg font-extrabold text-emerald-700">{adds}</p><p className="text-[0.7rem] font-semibold text-gray-600">Bago</p></div>
            <div className="rounded-xl bg-brand-light p-2"><p className="text-lg font-extrabold text-brand">{updates}</p><p className="text-[0.7rem] font-semibold text-gray-600">Ia-update</p></div>
            <div className="rounded-xl bg-gold-light p-2"><p className="text-lg font-extrabold text-yellow-900">{warnings}</p><p className="text-[0.7rem] font-semibold text-gray-600">Tingnan</p></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Select label="Kasarian ng lahat" options={["Lalaki", "Babae"]} placeholder="Hindi alam" value={sex} onChange={(e) => setSex(e.target.value)} />
            <Select label="Purok ng lahat" options={puroks} placeholder="Wala sa file" value={purok} onChange={(e) => setPurok(e.target.value)} />
          </div>
          <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto rounded-xl bg-gray-50 text-sm">
            {plan.map(({ r, name, match, warn }, i) => (
              <li key={`${name}-${i}`} className="px-3 py-2">
                <p className="flex items-center gap-1.5 font-semibold">
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  <span className={`shrink-0 rounded-full px-2 text-[0.65rem] font-bold ${match ? "bg-brand-light text-brand" : "bg-emerald-50 text-emerald-700"}`}>{match ? "update" : "bago"}</span>
                </p>
                <p className="text-xs text-gray-500">{[r.birthday || r.birthdayRaw, r.osca ? `OSCA ${r.osca}` : "", r.rrn ? `RRN ${r.rrn}` : "", r.note].filter(Boolean).join(" · ")}</p>
                {warn && <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-yellow-800"><AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {warn}</p>}
              </li>
            ))}
          </ul>
          {warnings > 0 && <p className="text-xs text-gray-600">Isasama pa rin ang may "Tingnan". Ayusin na lang ang birthday nila sa listahan pagkatapos (pindutin ang lapis).</p>}
        </>
      )}
      <ErrorText>{error}</ErrorText>
      {rows && <Button full loading={busy} onClick={save}>I-import ang {plan.length} senior</Button>}
    </div>
  );
}
