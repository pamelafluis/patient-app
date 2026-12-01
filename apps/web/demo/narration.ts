import { readFileSync } from "node:fs";

/** The voiceover file: a bold title line, then the spoken line, per scene. */
export function readNarration(path: string): { title: string; say: string }[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  const out: { title: string; say: string }[] = [];
  lines.forEach((l, i) => {
    const m = l.match(/^\*\*(.+)\*\*$/);
    if (m) out.push({ title: m[1]!, say: (lines[i + 1] ?? "").trim() });
  });
  return out;
}
