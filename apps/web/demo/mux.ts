// Lays each narration clip at the moment its scene appeared, and writes the narrated MP4
// (H.264 and AAC, so it plays everywhere): demo/out/capabilities/patient-app-capabilities.mp4.
//   bun demo/mux.ts        (from apps/web, after voice.ts and a recording timed to its clips)
// Needs ffmpeg on PATH or in FFMPEG_DIR.
import { copyFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("./out/capabilities/", import.meta.url));
const VOICE = fileURLToPath(new URL("./out/voice/", import.meta.url));
const ffmpeg = process.env.FFMPEG_DIR ? `${process.env.FFMPEG_DIR}/ffmpeg` : "ffmpeg";

const timeline: { at: number; title: string; say: string }[] = JSON.parse(readFileSync(`${OUT}timeline.json`, "utf8"));
const clips: { title: string; say: string; file: string }[] = JSON.parse(readFileSync(`${VOICE}lines.json`, "utf8"));
if (clips.length !== timeline.length || clips.some((c, i) => c.say !== timeline[i]!.say)) {
  throw new Error("The recording and the clips are from different scripts: run voice.ts, then record again.");
}

// The video starts a moment before the recorder's clock; a short lead keeps speech from beating the caption.
const LEAD_MS = 250;
const inputs = clips.flatMap((c) => ["-i", VOICE + c.file]);
const delays = clips.map((_, i) => `[${i + 1}:a]adelay=${Math.round(timeline[i]!.at * 1000 + LEAD_MS)}:all=1[a${i}]`);
const mix = `${clips.map((_, i) => `[a${i}]`).join("")}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,apad[voice]`;

const r = Bun.spawnSync(
  [
    ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
    "-i", `${OUT}patient-app-capabilities.webm`, ...inputs,
    "-filter_complex", [...delays, mix].join(";"),
    "-map", "0:v", "-map", "[voice]", "-shortest",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    "-c:a", "aac", "-b:a", "160k",
    `${OUT}patient-app-capabilities.mp4`,
  ],
  { stderr: "inherit", stdout: "inherit" },
);
if (r.exitCode !== 0) throw new Error(`ffmpeg failed (${r.exitCode})`);
// The public demo page (public/demo/index.html) plays this copy; it's ignored by Git and deployed with the site.
copyFileSync(`${OUT}patient-app-capabilities.mp4`, fileURLToPath(new URL("../public/demo/patient-app-capabilities.mp4", import.meta.url)));
console.log(`Wrote ${OUT}patient-app-capabilities.mp4 and copied it to public/demo/`);
