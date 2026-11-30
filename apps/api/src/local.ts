import { createApp } from "./app.ts";
import { fakeBriefModel } from "./brief/fake-model.ts";
import { rulesBriefModel } from "./brief/rules-model.ts";
import { envConfigProvider } from "./config.ts";

// Local development only: no login. Refuses to run inside Lambda.
if (process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error("local.ts must not run on Lambda");

// BRIEF_MODEL_ID=rules (what is deployed) or fake (for tests) shows the brief; unset hides it.
const standIns = new Map([
  ["fake", fakeBriefModel],
  ["rules", rulesBriefModel],
]);
const briefModel = standIns.get(process.env.BRIEF_MODEL_ID ?? "");
const app = createApp({ config: envConfigProvider(), briefModel });
const port = Number(process.env.PORT ?? 8787);
Bun.serve({ port, hostname: "127.0.0.1", fetch: app.fetch });
console.log(`API listening on http://127.0.0.1:${port}`);
