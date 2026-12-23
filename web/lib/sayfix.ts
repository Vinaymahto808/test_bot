/**
 * Pronunciation fixes for Neha's voice (owner 2026-12-23: "Hyryder ko 'hi-reader' bol rahi hai ... hard-coded kar do").
 * Only the text sent to the voice changes; the words on screen stay as written. Each rule was checked by a round trip
 * (Sarvam speaks it, Sarvam transcribes it back): "Hyryder" in an English sentence came back "हाइरिडर", "High Rider" came
 * back "हाई राइडर"; "km/l" was read "kilometre by L", "T&C" "T N C".
 * Prices (owner 2026-12-24: "10 point 99 lakh nhi bol rhi, 10 rs 99 lakh bol rhi"): every lakh figure is spoken as
 * "10 point 99 lakh" (das point ninyanve lakh), never with ₹/Rs/rupaye split inside the number (which Sarvam read as
 * "das rupaye ninyanve lakh"). Bare decimals in ranges ("12.80 se 23.80 lakh") get the same treatment.
 * The same rules are in agent/neha_agent.py (say_fix).
 */
const lakh = (a: string, b?: string) => (b ? `${a} point ${b} lakh` : `${a} lakh`);
const CUR = "(?:₹|Rs\\.?|INR)";
const UNIT = "(?:lakh|lac|लाख)";
const SEP = "(?:\\s*[-–—]\\s*|\\s+(?:to|se|से)\\s+)";

export function sayFix(t: string): string {
  // repair currency glued INSIDE a number ("10 rupaye 99 lakh", "10 ₹ 99 lakh", "10 point 99 rupaye lakh")
  const broken = new RegExp(
    `(\\d{1,3})\\s*(?:${CUR}|rupaye|rupees)\\s*(?:point\\s*)?(\\d{1,2})\\s*(?:rupaye\\s*)?(${UNIT})\\b` +
      `|(\\d{1,3})\\s*point\\s*(\\d{1,2})\\s*(?:${CUR}|rupaye|rupees)\\s*(${UNIT})\\b`,
    "gi",
  );
  // if one end of a price range carries "lakh" (or a ₹ decimal), BOTH ends are lakh figures, e.g.
  // "12.80 se 23.80 lakh", "10.99 lakh se 20.19", "₹10.99 - ₹20.19", "10-12 lakh"
  const range = new RegExp(
    `(${CUR}\\s*)?(\\d{1,3})(?:\\.(\\d{1,2}))?(?:\\s*(${UNIT}))?(${SEP})(${CUR}\\s*)?(\\d{1,3})(?:\\.(\\d{1,2}))?(?:\\s*(${UNIT}))?`,
    "gi",
  );
  const single = new RegExp(`(${CUR}\\s*)?(\\d{1,3})(?:\\.(\\d{1,2}))?(?:\\s*(${UNIT}))\\b`, "gi");
  const shortLakh = new RegExp(`(${CUR}\\s*)(\\d{1,3})\\.(\\d{1,2})\\s*L\\b`, "g");
  const rupeeDecimal = new RegExp(`(${CUR}\\s*)(\\d{1,3})\\.(\\d{1,2})\\b`, "gi");

  t = t
    .replace(/\b(?:Hyryder|Hyrider|Hyrydr|Hairaider|Hi-?rider)\b/gi, "High Rider")
    .replace(/लाखों|लाख/g, "lakh")
    .replace(/रुपये|रुपया|रू\./g, "rupaye")
    .replace(/से/g, "se")
    .replace(broken, (_m, a, b, _u, a2, b2) => lakh(a || a2, b || b2))
    .replace(range, (m, c1, a, b, u1, sep, c2, c, d, u2) => {
      // keep plain numbers/plain integer-rupee ranges alone (e.g. "5 to 7 seat", "₹18,500 - ₹22,000")
      if (!u1 && !u2 && !((c1 || c2) && (b || d))) return m;
      const out = `${lakh(a, b)} se ${lakh(c, d)}${(c1 || c2) && !(b || d) ? " rupaye" : ""}`;
      return /^[-–—]$/.test(sep.trim()) ? `${out} tak` : out;
    })
    .replace(single, (_m, c, a, b) => `${lakh(a, b)}${c && !b ? " rupaye" : ""}`)
    .replace(shortLakh, (_m, _c, a, b) => lakh(a, b))
    .replace(rupeeDecimal, (_m, _c, a, b) => lakh(a, b))
    .replace(new RegExp(`${CUR}\\s*([\\d,]+)`, "g"), "$1 rupaye")
    .replace(/\bkm\s*\/\s*l(?:itre|iter)?\b/gi, "km per litre")
    .replace(/\bkm\s*\/\s*kg\b/gi, "km per kg")
    .replace(/\bkm\s*\/\s*h(?:r)?\b/gi, "km per hour")
    .replace(/\bT\s*&\s*C\b/gi, "terms and conditions");

  // last-resort for bare decimals left in a price sentence (e.g. "E petrol 10.99, S petrol 12.51"),
  // never touching engine size ("1.5L") or mileage ("27.97 km per litre")
  if (/(?:price|₹|lakh|ex-showroom|on-road|rupaye|Rs\.?|INR|petrol|hybrid|cng|variant)/i.test(t)) {
    t = t
      .replace(/\b(\d{1,2})\.(\d{2})\s*L\b/gi, (_m, a, b) => lakh(a, b))
      .replace(
        /\b(\d{1,2})\.(\d{2})\b(?!\s*(?:L\b|km|kg|lakh|lac|%|percent|rupaye|rupees|rs|inr))/gi,
        (_m, a, b) => lakh(a, b),
      );
  }
  return t
    .replace(/(\d)\.(\d+)/g, "$1 point $2")
    .replace(/(\d)\s*%/g, "$1 percent")
    .replace(/\s*&\s*/g, " and ");
}
