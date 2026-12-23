import fs from "node:fs";
import path from "node:path";

/** One Galaxy Toyota page the bot sits on (built by D:/avatar_rnd/pagebot_all/build_kb.py into kb/pages.json). */
export interface PageKb {
  key: string;
  path: string;
  url: string;
  kind: string;
  topic: string;
  label: string;
  hello: string;
  chips: string[];
  testdrive: string;
  text: string;
}

let cache: { at: number; pages: Record<string, PageKb> } | null = null;

/** The page entry for a key such as "offer_hyryder"; re-read every minute so a rebuilt KB needs no restart. */
export function getPage(key: string): PageKb | null {
  if (!/^[a-z0-9_]{1,40}$/.test(key)) return null;
  if (!cache || Date.now() - cache.at > 60_000) {
    try {
      const list = JSON.parse(fs.readFileSync(path.join(process.cwd(), "kb", "pages.json"), "utf8")) as PageKb[];
      cache = { at: Date.now(), pages: Object.fromEntries(list.map((p) => [p.key, p])) };
    } catch (err) {
      console.error("pages.json not readable:", err);
      cache = { at: Date.now(), pages: {} };
    }
  }
  return cache.pages[key] ?? null;
}
