import { describe, expect, test } from "bun:test";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { brief } from "../e2e/fake-api.ts";
import { PatientChartPage } from "../src/features/chart/PatientChartPage.tsx";
import { detail, mockApi, renderApp } from "./helpers.tsx";

const ok = (data: unknown) => ({ status: "ok", data });
const summary = (briefEnabled = true) => ({
  patient: detail({ displayName: "Adams, Daniel" }),
  asOf: "2026-11-24",
  briefEnabled,
  vitals: ok({ bp: null, heartRate: null, temperature: null, respiration: null, spo2: null }),
  conditions: ok({ items: [], more: false }),
  medications: ok({ items: [], more: false }),
});

type Reply = { status?: number; body: unknown };
function open(reply: () => Reply | Promise<Reply> = () => ({ body: brief }), route = "/patients/p1?tab=brief", enabled = true) {
  const calls = mockApi({
    "GET /api/patients/p1/summary": () => ({ body: summary(enabled) }),
    "GET /api/patients/p1": () => ({ body: detail() }),
    "PUT /api/patients/p1": () => ({ body: { ...detail(), conflictProtection: true } }),
    "GET /api/patients/p1/history/immunizations": () => ({ body: { items: [] } }),
    "GET /api/patients/p1/vitals/bp": () => ({ body: { readings: [] } }),
    "POST /api/patients/p1/brief": reply,
  });
  // The signal of each brief request, to see whether it was aborted.
  const signals: AbortSignal[] = [];
  const served = globalThis.fetch;
  globalThis.fetch = ((input: any, init?: RequestInit) => {
    if (init?.method === "POST") signals.push(init.signal!);
    return served(input, init);
  }) as typeof fetch;
  renderApp(
    <>
      <Link to="/patients">Leave the chart</Link>
      <Routes>
        <Route path="/patients/:id" element={<PatientChartPage />} />
        <Route path="/patients" element={<p>Patient list</p>} />
      </Routes>
    </>,
    route,
  );
  const prepared = () => calls.filter((c) => c.url.pathname.endsWith("/brief")).length;
  return { prepared, signals };
}
const prepare = async () => userEvent.click(await screen.findByRole("button", { name: "Prepare brief" }));

describe("brief tab", () => {
  test("sits second, and nothing is prepared until asked", async () => {
    const { prepared } = open();
    await screen.findByRole("button", { name: "Prepare brief" });
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Summary", "Brief", "Vitals trends", "Full history"]);
    expect(screen.getByText(/Check sources/)).toBeTruthy();
    expect(screen.queryByText(/AI-generated/)).toBeNull();
    expect(prepared()).toBe(0);
  });

  test("is hidden when no model is configured, even if the URL asks for it", async () => {
    open(undefined, "/patients/p1?tab=brief", false);
    expect(await screen.findByText("Active conditions (0)")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Brief" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Prepare brief" })).toBeNull();
  });

  test("warns that the patient has died, and offers nothing to ask", async () => {
    open(() => ({ body: { ...brief, deceased: { date: "2016-08-01" }, ask: [] } }));
    await prepare();
    expect(await screen.findByText("This record says the patient died on 1 Aug 2016. Check before preparing for a visit.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Consider asking" })).toBeNull();
  });

  test("shows the lines, what was left out and how many lines were removed", async () => {
    open();
    await prepare();
    expect(await screen.findByRole("heading", { name: "Changed since 3 Mar 2026" })).toBeTruthy();
    expect(screen.getByText("Blood pressure rose from 132/84 to 148/92.")).toBeTruthy();
    expect(screen.getByText("Not included: immunizations (couldn't load)")).toBeTruthy();
    expect(screen.getByText("1 line removed because it couldn't be matched to a record.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("The brief is ready.");
    expect(screen.getByRole("button", { name: "Prepare again" })).toBeTruthy();
    expect(screen.queryByText("This record has little recent data.")).toBeNull();
  });

  test("an empty list says nothing was found, never none, and little data is said", async () => {
    open(() => ({ body: { ...brief, changes: [], openItems: [], ask: [], sources: [], notIncluded: [], dropped: 0, littleData: true } }));
    await prepare();
    expect(await screen.findAllByText("Nothing found in the records included")).toHaveLength(3);
    expect(screen.getByText("This record has little recent data.")).toBeTruthy();
    expect(screen.queryByText(/Not included|removed/)).toBeNull();
  });

  test("model text is shown as written, not as markup", async () => {
    const text = "<b>Bold</b> [link](https://example.com)";
    open(() => ({ body: { ...brief, changes: [{ text, sources: ["S1"] }] } }));
    await prepare();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "link" })).toBeNull();
  });

  test("a source opens its record, and Open in chart goes to it without preparing again", async () => {
    const { prepared } = open();
    await prepare();
    // Numbered in reading order: the first line cites S2 then S1.
    await userEvent.click((await screen.findAllByRole("button", { name: "Source 2: blood pressure, 2 Nov 2026" }))[0]!);
    const popover = await screen.findByRole("dialog");
    expect(within(popover).getByText("Blood pressure 148/92 mmHg")).toBeTruthy();
    await userEvent.click(within(popover).getByRole("button", { name: "Open in chart" }));
    expect(await screen.findByText("No blood pressure readings recorded")).toBeTruthy();

    await userEvent.click(screen.getByRole("tab", { name: "Brief" }));
    expect(await screen.findByText("Latest blood pressure is above goal.")).toBeTruthy();
    expect(prepared()).toBe(1);
  });

  test("while preparing it can be cancelled", async () => {
    open(() => new Promise<Reply>(() => {}));
    await prepare();
    expect(await screen.findByText("Reading the record…")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Prepare brief" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Reading the record…")).toBeNull());
    expect((screen.getByRole("button", { name: "Prepare brief" }) as HTMLButtonElement).disabled).toBe(false);
  });

  test("switching tabs lets a brief finish preparing; leaving the chart cancels it", async () => {
    const { prepared, signals } = open(() => new Promise<Reply>(() => {}));
    await prepare();
    await userEvent.click(screen.getByRole("tab", { name: "Summary" }));
    expect(await screen.findByText("Active conditions (0)")).toBeTruthy();
    expect(signals[0]!.aborted).toBe(false);
    await userEvent.click(screen.getByRole("tab", { name: "Brief" }));
    expect(screen.getByText("Reading the record…")).toBeTruthy();

    await userEvent.click(screen.getByRole("link", { name: "Leave the chart" }));
    await waitFor(() => expect(signals[0]!.aborted).toBe(true));
    expect(prepared()).toBe(1);
  });

  test.each([
    [429, { message: "Too Many Requests" }, "Too many brief requests. Try again shortly."],
    [504, { message: "Gateway Timeout" }, "Preparing the brief took too long."],
    [502, { message: "The brief couldn't be checked against the record." }, "The brief couldn't be checked against the record."],
  ])("a %i is an error with its own wording, and Retry runs it again", async (status, body, message) => {
    let fail = true;
    const { prepared } = open(() => (fail ? { status, body } : { body: brief }));
    await prepare();
    expect(await screen.findByText(message)).toBeTruthy();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Latest blood pressure is above goal.")).toBeTruthy();
    expect(prepared()).toBe(2);
  });

  test("editing the patient discards the brief without preparing a new one", async () => {
    const { prepared } = open();
    await prepare();
    await screen.findByText("Latest blood pressure is above goal.");
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect((screen.getByLabelText(/Family name/) as HTMLInputElement).value).toBe("Family1"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByText("Latest blood pressure is above goal.")).toBeNull());
    expect(await screen.findByRole("button", { name: "Prepare brief" })).toBeTruthy();
    expect(prepared()).toBe(1);
  });
});
