import { BARANGAY_CITY } from "@/lib/constants";
import { LogoMark } from "@/components/BarangayLogo";

/** A phone number shown on the back of the ID. */
export interface IdHotline {
  name: string;
  number: string;
}

/**
 * The back of the Barangay ID: same ivory paper and gold lines as the front (BarangayIdCard), with the address,
 * emergency numbers and the rules of use. Same width as the front and about the same height, so both sides
 * can be printed and glued or laminated back to back.
 */
export function BarangayIdBack({ idNo, purok, hotlines }: { idNo: string; purok: string; hotlines: IdHotline[] }) {
  const rules = [
    "Ang ID na ito ay pag-aari ng Barangay Malineng at para lamang sa taong nakapangalan dito.",
    "Hindi maaaring ipahiram, ibenta o gamitin ng ibang tao.",
    "I-scan ang QR sa harap para malaman kung totoo at verified ang ID.",
    "Kung napulot, pakisuyong ibalik sa Barangay Hall ng Malineng.",
  ];
  return (
    <section
      className="look-paper relative mx-auto flex min-h-[39rem] max-w-sm flex-col overflow-hidden rounded-3xl bg-[#FBF6E6] text-[#0B2B57] shadow-float ring-1 ring-[#B8921E]/60 print:shadow-none"
      style={{
        WebkitPrintColorAdjust: "exact",
        printColorAdjust: "exact",
        backgroundImage:
          "radial-gradient(120% 70% at 0% 0%, rgba(217,182,72,0.2) 0%, rgba(217,182,72,0) 60%), radial-gradient(90% 60% at 100% 100%, rgba(11,43,87,0.06) 0%, rgba(11,43,87,0) 60%)",
      }}
      aria-label="Likod ng Barangay ID"
    >
      <div className="h-[7px] bg-gradient-to-r from-[#9A7B12] via-[#D9B648] to-[#9A7B12]" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/seal-barangay.webp" alt="" aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-[19rem] w-[19rem] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-[0.06]" />

      <div className="relative flex flex-1 flex-col p-5">
        <div className="flex items-center justify-between border-b border-[#0B2B57]/20 pb-2 text-[0.62rem] font-extrabold uppercase tracking-[0.25em] text-[#5F6A7E]">
          <span>Resident ID</span>
          <span className="font-black text-[#0B2B57]">{idNo}</span>
        </div>

        <p className="mt-4 text-[0.55rem] font-bold uppercase tracking-[0.2em] text-[#5F6A7E]">Tirahan</p>
        <p className="text-sm font-bold">{purok ? `${purok}, ` : ""}Barangay Malineng</p>
        <p className="text-sm font-bold">{BARANGAY_CITY}</p>

        <p className="mt-4 text-[0.55rem] font-bold uppercase tracking-[0.2em] text-[#5F6A7E]">Sa oras ng emergency, tumawag sa</p>
        <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-2 rounded-2xl bg-[#0B2B57]/[0.06] p-3">
          {hotlines.map((h) => (
            <div key={h.name} className="min-w-0">
              <dt className="truncate text-[0.6rem] font-bold uppercase tracking-wide text-[#5F6A7E]">{h.name}</dt>
              <dd className="truncate text-[0.9rem] font-black tabular-nums">{h.number}</dd>
            </div>
          ))}
        </dl>

        <div className="my-4 h-px bg-gradient-to-r from-transparent via-[#B8921E] to-transparent opacity-70" />

        <p className="text-[0.55rem] font-bold uppercase tracking-[0.2em] text-[#5F6A7E]">Mga paalala</p>
        <ol className="mt-1.5 list-decimal space-y-1.5 pl-4 text-[0.72rem] leading-snug">
          {rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>

        <div className="mt-auto flex items-center gap-3 pt-5">
          <LogoMark size="h-10 w-10" textClass="text-sm" />
          <div className="min-w-0 leading-tight">
            <p className="text-[0.58rem] font-bold uppercase tracking-[0.2em] text-[#B8921E]">Republika ng Pilipinas</p>
            <p className="text-[0.85rem] font-black uppercase tracking-wide">Barangay Malineng</p>
            <p className="text-[0.62rem] text-[#5F6A7E]">Valid habang verified ang account sa barangay-malineng.web.app</p>
          </div>
        </div>
      </div>

      <div className="h-[7px] bg-gradient-to-r from-[#9A7B12] via-[#D9B648] to-[#9A7B12]" />
    </section>
  );
}

/**
 * The numbers printed on the back, from Settings (only the ones that are filled in): Tanod, Health Center,
 * the Cuyapo Municipal Police Station (first number of the "Police" hotline), then 911.
 */
export function idHotlines(
  e: { tanod?: string; healthCenter?: string } | undefined,
  hotlines: { name: string; numbers: string[] }[] = [],
): IdHotline[] {
  const list: IdHotline[] = [];
  if (e?.tanod) list.push({ name: "Tanod", number: e.tanod });
  if (e?.healthCenter) list.push({ name: "Health Center", number: e.healthCenter });
  const police = hotlines.find((h) => /police|pulis|pnp/i.test(h.name) && h.numbers[0]);
  if (police) list.push({ name: "Cuyapo Police", number: police.numbers[0] });
  list.push({ name: "Nationwide", number: "911" });
  return list;
}
