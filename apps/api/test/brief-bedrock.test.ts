import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, test } from "bun:test";
import { bedrockBriefModel, converseInput } from "../src/brief/bedrock-model.ts";
import { BriefError, type BriefInput } from "../src/brief/model.ts";

const input: BriefInput = {
  asOf: "2026-11-24",
  since: "2026-03-03",
  patient: { age: 76, gender: "female" },
  notIncluded: [{ section: "immunizations", reason: "failed" }],
  facts: [{ id: "S1", kind: "vital", label: "Blood pressure 152/94 mmHg", date: "2026-11-02T09:00:00Z", note: "latest, above goal", ago: "22 d ago", afterSince: true, link: { tab: "trends", vital: "bp" } }],
};
const reply = { changes: [], openItems: [{ text: "Latest blood pressure is above goal.", sources: ["S1"] }], ask: [] };

const answer = (text: string, stopReason = "end_turn") =>
  ({
    stopReason,
    usage: { inputTokens: 900, outputTokens: 80, totalTokens: 980 },
    output: { message: { role: "assistant", content: [{ reasoningContent: { reasoningText: { text: "thinking" } } }, { text }] } },
  }) as unknown as ConverseCommandOutput;

const generate = (send: () => Promise<ConverseCommandOutput>) => bedrockBriefModel({ modelId: "m", region: "us-east-1", send }).generate(input, new AbortController().signal);

describe("bedrockBriefModel", () => {
  test("returns the parsed reply, ignoring reasoning blocks, and reports tokens", async () => {
    const used: unknown[] = [];
    const sent: ConverseCommandInput[] = [];
    const model = bedrockBriefModel({
      modelId: "m",
      region: "us-east-1",
      send: async (request) => (sent.push(request), answer(JSON.stringify(reply))),
      onUsage: (usage) => used.push(usage),
    });
    expect(await model.generate(input, new AbortController().signal)).toEqual(reply);
    expect(used).toEqual([{ inputTokens: 900, outputTokens: 80 }]);
    expect(sent[0]).toEqual(converseInput("m", input));
  });

  test("asks for the reply schema with a token limit, and sends the records without links", () => {
    const request = converseInput("openai.gpt-oss-20b-1:0", input);
    expect(request.inferenceConfig).toEqual({ maxTokens: 4000, temperature: 0 });
    const format = request.outputConfig!.textFormat!;
    expect(format.type).toBe("json_schema");
    expect(JSON.parse(format.structure!.jsonSchema!.schema!).required).toEqual(["changes", "openItems", "ask"]);
    const sent = JSON.parse(request.messages![0]!.content![0]!.text!);
    expect(sent).toMatchObject({ asOf: "2026-11-24", patient: { age: 76, gender: "female" }, notIncluded: input.notIncluded });
    expect(sent.records).toEqual([{ id: "S1", kind: "vital", text: "Blood pressure 152/94 mmHg", date: "2026-11-02", note: "latest, above goal", ago: "22 d ago", changedSince: true }]);
  });

  test("sends no temperature to Claude models", () => {
    expect(converseInput("us.anthropic.claude-haiku-5-5", input).inferenceConfig).toEqual({ maxTokens: 4000 });
  });

  test("a cut-off, filtered or unreadable reply is unusable, without quoting it", async () => {
    for (const output of [answer(JSON.stringify(reply), "max_tokens"), answer("", "content_filtered"), answer("secret record text, not JSON")]) {
      const error = await generate(async () => output).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BriefError);
      expect((error as BriefError).kind).toBe("unusable");
      expect((error as BriefError).message).not.toContain("secret");
    }
  });

  test("throttling is reported as such, and other failures are passed on", async () => {
    const failing = (name: string) => generate(async () => Promise.reject(Object.assign(new Error("no"), { name }))).catch((e: unknown) => e);
    expect(((await failing("ThrottlingException")) as BriefError).kind).toBe("throttled");
    expect(((await failing("AccessDeniedException")) as Error).name).toBe("AccessDeniedException");
  });
});
