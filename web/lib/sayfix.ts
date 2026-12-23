/**
 * Pronunciation fixes for Neha's voice (owner 2026-12-23: "Hyryder ko 'hi-reader' bol rahi hai ... hard-coded kar do").
 * Only the text sent to the voice changes; the words on screen stay as written. Each rule was checked by a round trip
 * (Sarvam speaks it, Sarvam transcribes it back): "Hyryder" in an English sentence came back "हाइरिडर", "High Rider" came
 * back "हाई राइडर"; "km/l" was read "kilometre by L", "T&C" "T N C", "₹10.99 Lakh" "das dashamlav nau nau lakh".
 * The same rules are in agent/neha_agent.py (say_fix).
 */
const lakh = (a: string, b?: string) => {
  const h = b ? Math.round(Number(`0.${b}`) * 100) : 0;
  return h ? `${a} lakh ${h} hazaar` : `${a} lakh`;
};
export function sayFix(t: string): string {
  return t
    .replace(/\b(?:Hyryder|Hyrider|Hyrydr|Hairaider|Hi-?rider)\b/gi, "High Rider")
    .replace(/(₹\s?)?(\d+)(?:\.(\d{1,2}))?\s*(?:lakh|lac|L)\b\s*[-–]\s*(₹\s?)?(\d+)(?:\.(\d{1,2}))?\s*(?:lakh|lac|L)\b/gi,
      (_m, r1, a, b, _r2, c, d) => `${lakh(a, b)} se ${lakh(c, d)}${r1 ? " rupaye" : ""} tak`)
    .replace(/(₹\s?)?(\d+)(?:\.(\d{1,2}))?\s*(?:lakh|lac)\b/gi, (_m, r, a, b) => `${lakh(a, b)}${r ? " rupaye" : ""}`)
    .replace(/₹\s?([\d,]+)/g, "$1 rupaye")
    .replace(/\bkm\s*\/\s*l(?:itre|iter)?\b/gi, "km per litre")
    .replace(/\bkm\s*\/\s*kg\b/gi, "km per kg")
    .replace(/\bkm\s*\/\s*h(?:r)?\b/gi, "km per hour")
    .replace(/\bT\s*&\s*C\b/gi, "terms and conditions")
    .replace(/(\d)\.(\d+)/g, "$1 point $2")
    .replace(/(\d)\s*%/g, "$1 percent")
    .replace(/\s*&\s*/g, " and ");
}
