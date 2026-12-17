import { unzipSync, strFromU8 } from "fflate";

/** One person read from an imported list (OSCA masterlist). */
export interface ImportRow {
  lastName: string;
  firstName: string;
  middleName: string;
  extName: string;
  osca: string;
  fscap: string;
  rrn: string;
  /** YYYY-MM-DD, or "" when the date in the file could not be read. */
  birthday: string;
  /** The date exactly as written in the file (shown when it could not be read). */
  birthdayRaw: string;
  /** Words written where an ID number should be ("Refused", "NOT REGISTERED"), kept as a note. */
  note: string;
}

export interface ImportResult {
  rows: ImportRow[];
  /** "Lalaki" / "Babae" when the file's title says so (e.g. "LIST OF MALE SENIOR CITIZEN"). */
  sexGuess: "" | "Lalaki" | "Babae";
}

/** "DELA CRUZ" -> "Dela Cruz", "SR." -> "Sr." */
export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s\-'(])([a-zñ])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

export function fullNameOf(r: ImportRow): string {
  return titleCase([r.firstName, r.middleName, r.lastName, r.extName].filter(Boolean).join(" "));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Reads MM/DD/YYYY, MM-DD-YY, MMDDYYYY, a missing slash like 0114/1945, or "MAY 10, 1961".
 * Two-digit years are 19xx (these are seniors). Returns "" when it is not a real date.
 */
export function parseBirthday(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  let m = 0, d = 0, y = 0;
  const parts = raw.split(/[/.,\-\s]+/).filter(Boolean);
  const monthName = parts.length === 3 ? MONTHS.indexOf(parts[0].slice(0, 3).toLowerCase()) : -1;
  if (monthName >= 0) {
    m = monthName + 1;
    d = Number(parts[1]);
    y = Number(parts[2]);
  } else if (parts.length === 3) {
    [m, d, y] = parts.map(Number);
  } else if (digits.length === 8) {
    m = Number(digits.slice(0, 2));
    d = Number(digits.slice(2, 4));
    y = Number(digits.slice(4));
  } else {
    return "";
  }
  if (y < 100) y += 1900;
  const date = new Date(y, m - 1, d);
  if (!y || y < 1900 || date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const COLUMNS: [keyof Omit<ImportRow, "birthday" | "birthdayRaw"> | "birth", RegExp][] = [
  ["lastName", /last\s*name|apelyido/i],
  ["firstName", /first\s*name|pangalan/i],
  ["middleName", /middle/i],
  ["extName", /ext/i],
  ["osca", /osca/i],
  ["fscap", /fscap/i],
  ["rrn", /rrn/i],
  ["birth", /birth|kaarawan/i],
];

/** Turns a table (first row = headers) into people. Rows without a first or last name are skipped. */
function rowsFromTable(table: string[][]): ImportRow[] {
  const headerAt = table.findIndex((r) => r.some((c) => /first\s*name/i.test(c)) && r.some((c) => /last\s*name/i.test(c)));
  if (headerAt < 0) throw new Error("Walang nakitang header na LAST NAME at FIRST NAME sa file.");
  const header = table[headerAt];
  const col: Partial<Record<string, number>> = {};
  for (const [key, re] of COLUMNS) {
    const i = header.findIndex((h, idx) => re.test(h) && !Object.values(col).includes(idx));
    if (i >= 0) col[key] = i;
  }
  const get = (r: string[], k: string) => (col[k] === undefined ? "" : (r[col[k] as number] ?? "").replace(/\s+/g, " ").trim());
  return table
    .slice(headerAt + 1)
    .map((r) => {
      const birthdayRaw = get(r, "birth");
      // An ID column holding words instead of a number ("Refused", "NOT REGISTERED") becomes a note.
      const notes: string[] = [];
      const idOrNote = (k: string) => {
        const v = get(r, k);
        if (v && !/\d/.test(v)) {
          if (!notes.includes(v)) notes.push(v);
          return "";
        }
        return v;
      };
      return {
        lastName: get(r, "lastName"),
        firstName: get(r, "firstName"),
        middleName: get(r, "middleName"),
        extName: get(r, "extName"),
        osca: idOrNote("osca"),
        fscap: idOrNote("fscap"),
        rrn: idOrNote("rrn"),
        birthday: parseBirthday(birthdayRaw),
        birthdayRaw,
        note: notes.join(", "),
      };
    })
    .filter((r) => r.firstName && r.lastName);
}

function guessSex(text: string): ImportResult["sexGuess"] {
  if (/\b(female|babae)\b/i.test(text)) return "Babae";
  if (/\b(male|lalaki|lalake)\b/i.test(text)) return "Lalaki";
  return "";
}

/** Word file: the first table in word/document.xml; the title in the header (or file name) tells male/female. */
function readDocx(bytes: Uint8Array, fileName: string): ImportResult {
  const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" || /^word\/header\d*\.xml$/.test(f.name) });
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("Hindi mabasa ang Word file.");
  const doc = new DOMParser().parseFromString(strFromU8(xml), "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const text = (el: Element) => Array.from(el.getElementsByTagNameNS(W, "t")).map((t) => t.textContent ?? "").join("");
  const tbl = doc.getElementsByTagNameNS(W, "tbl")[0];
  if (!tbl) throw new Error("Walang table sa Word file.");
  // A cell that spans several columns (gridSpan) is followed by empty cells, so the columns stay in line.
  const table = Array.from(tbl.getElementsByTagNameNS(W, "tr")).map((tr) =>
    Array.from(tr.getElementsByTagNameNS(W, "tc")).flatMap((tc) => {
      const span = Number(tc.getElementsByTagNameNS(W, "gridSpan")[0]?.getAttributeNS(W, "val") ?? tc.getElementsByTagNameNS(W, "gridSpan")[0]?.getAttribute("w:val") ?? 1) || 1;
      return [text(tc), ...Array(Math.max(0, span - 1)).fill("")];
    }),
  );
  const headerText = Object.entries(files)
    .filter(([n]) => n.startsWith("word/header"))
    .map(([, b]) => strFromU8(b).replace(/<[^>]+>/g, " "))
    .join(" ");
  return { rows: rowsFromTable(table), sexGuess: guessSex(`${headerText} ${fileName}`) };
}

/** CSV with the same headers (LAST NAME, FIRST NAME, ...). */
function readCsv(textIn: string, fileName: string): ImportResult {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < textIn.length; i++) {
    const c = textIn[i];
    if (q) {
      if (c === '"' && textIn[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && textIn[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return { rows: rowsFromTable(rows), sexGuess: guessSex(fileName) };
}

export async function readImportFile(file: File): Promise<ImportResult> {
  if (file.size > 5_000_000) throw new Error("Masyadong malaki ang file (hanggang 5 MB lang).");
  const name = file.name.toLowerCase();
  if (name.endsWith(".docx")) return readDocx(new Uint8Array(await file.arrayBuffer()), file.name);
  if (name.endsWith(".csv")) return readCsv(await file.text(), file.name);
  throw new Error("Word (.docx) o CSV lang ang pwede. Kung .doc ito, i-save muna bilang .docx.");
}
