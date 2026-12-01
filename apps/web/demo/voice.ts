// Synthesizes capabilities.voiceover.md with Amazon Polly, one clip per scene, into
// demo/out/voice/, and writes lines.json (each line's clip and length) for the recorder.
// Clips are cached by text and voice, so only changed lines are synthesized (and billed) again.
//   bun demo/voice.ts            (from apps/web; uses the AWS CLI with AWS_PROFILE, default patient-app)
// Needs polly:SynthesizeSpeech, and ffprobe on PATH or in FFMPEG_DIR.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readNarration } from "./narration.ts";

const VOICE = { id: process.env.POLLY_VOICE ?? "Ruth", engine: process.env.POLLY_ENGINE ?? "generative", region: process.env.POLLY_REGION ?? "us-east-1" };
const DIR = fileURLToPath(new URL("./out/voice/", import.meta.url));
const tool = (name: string) => (process.env.FFMPEG_DIR ? `${process.env.FFMPEG_DIR}/${name}` : name);

/** Spellings for the ear only; the script keeps the written form. */
const spoken = (text: string) => text.replace(/\bFHIR\b/g, "fire");

function run(cmd: string[]) {
  const r = Bun.spawnSync(cmd, { stderr: "pipe", stdout: "pipe", env: { AWS_PROFILE: "patient-app", ...process.env } });
  if (r.exitCode !== 0) throw new Error(`${cmd[0]} failed: ${r.stderr.toString().replace(/\d{12}/g, "<account>").trim()}`);
  return r.stdout.toString();
}

mkdirSync(DIR, { recursive: true });
const narration = readNarration(fileURLToPath(new URL("./capabilities.voiceover.md", import.meta.url)));
const lines = [];
let made = 0;
for (const [i, { title, say }] of narration.entries()) {
  if (!say) throw new Error(`Scene ${i + 1} (${title}) has no line`);
  const file = `${createHash("sha1").update(`${VOICE.engine}|${VOICE.id}|${spoken(say)}`).digest("hex").slice(0, 16)}.mp3`;
  if (!existsSync(DIR + file)) {
    run(["aws", "polly", "synthesize-speech", "--region", VOICE.region, "--engine", VOICE.engine, "--voice-id", VOICE.id, "--output-format", "mp3", "--sample-rate", "24000", "--text", spoken(say), DIR + file]);
    made++;
  }
  const seconds = Number(run([tool("ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", DIR + file]).trim());
  lines.push({ title, say, file, seconds });
}
writeFileSync(DIR + "lines.json", JSON.stringify(lines, null, 2));

const speech = lines.reduce((s, l) => s + l.seconds, 0);
const words = narration.reduce((s, l) => s + l.say.split(/\s+/).length, 0);
console.log(`${lines.length} lines, ${made} synthesized, ${words} words, ${speech.toFixed(1)} s of speech (${VOICE.engine} ${VOICE.id})`);
