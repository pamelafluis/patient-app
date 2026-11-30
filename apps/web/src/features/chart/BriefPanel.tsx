import { useState } from "react";
import { Alert, Anchor, Badge, Box, Button, Drawer, Flex, Group, Popover, Skeleton, Stack, Text, Title, UnstyledButton, VisuallyHidden } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Info, TriangleAlert } from "lucide-react";
import { VITAL_LABELS, type Brief, type BriefLine, type BriefLink, type BriefSection, type BriefSource } from "@patient-app/shared";
import { api, ApiError } from "../../lib/api.ts";
import { formatDate } from "../../lib/format.ts";
import { SectionError } from "./SummaryPanel.tsx";

const briefKey = (id: string) => ["chart", "brief", id] as const;

/**
 * Each run reads many records from the FHIR server, so it only starts when asked (`refetch`), is never retried or refreshed
 * on its own, and the result stays in memory until the page is reloaded.
 */
export function useBrief(id: string) {
  return useQuery({
    queryKey: briefKey(id),
    queryFn: ({ signal }) => api.prepareBrief(id, signal),
    enabled: false,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

const SECTION_NAMES: Record<BriefSection, string> = {
  vitals: "vital signs",
  conditions: "conditions",
  medications: "medications",
  allergies: "allergies",
  encounters: "encounters",
  immunizations: "immunizations",
};

const LISTS = ["changes", "openItems", "ask"] as const;

/** The API's wording, except that the gateway answers throttling and timeouts in its own. */
function errorMessage(e: Error) {
  const status = e instanceof ApiError ? e.status : undefined;
  if (status === 429) return "Too many brief requests. Try again shortly.";
  if (status === 504) return "Preparing the brief took too long.";
  return e.message;
}

/** What a screen reader calls a source: "Source 2: blood pressure, 9 Oct 2026". */
function sourceName(n: number, s: BriefSource) {
  const what = s.link.tab === "trends" ? VITAL_LABELS[s.link.vital].toLowerCase() : s.label;
  return `Source ${n}: ${what}${s.date ? `, ${formatDate(s.date)}` : ""}`;
}

function SourceDetail({ source, onOpen }: { source: BriefSource; onOpen: () => void }) {
  return (
    <Stack gap={4} align="flex-start">
      <Text size="sm" fw={500}>
        {source.label}
      </Text>
      <Text size="xs" c="dimmed">
        {formatDate(source.date)}
        {source.status ? ` · ${source.status}` : ""}
      </Text>
      <Anchor component="button" type="button" size="sm" onClick={onOpen}>
        Open in chart
      </Anchor>
    </Stack>
  );
}

function SourceChip({ n, source, onOpen }: { n: number; source: BriefSource; onOpen: (link: BriefLink) => void }) {
  const [opened, setOpened] = useState(false);
  const phone = useMediaQuery("(max-width: 48em)");
  const name = sourceName(n, source);
  // Closed before leaving: the hidden tab keeps its state, so Back would otherwise find it still open.
  const openInChart = () => {
    setOpened(false);
    onOpen(source.link);
  };
  const detail = <SourceDetail source={source} onOpen={openInChart} />;
  const chip = (
    <UnstyledButton aria-label={name} aria-haspopup="dialog" aria-expanded={opened} onClick={() => setOpened((o) => !o)}>
      <Badge variant="default" radius="sm" style={{ cursor: "pointer" }}>
        {n}
      </Badge>
    </UnstyledButton>
  );

  // A popover has no room on a phone, so the same detail comes up from the bottom.
  if (phone) {
    return (
      <>
        {chip}
        <Drawer opened={opened} onClose={() => setOpened(false)} position="bottom" size="auto" title={`Source ${n}`} closeButtonProps={{ "aria-label": "Close source" }} returnFocus>
          {detail}
        </Drawer>
      </>
    );
  }
  return (
    <Popover opened={opened} onChange={setOpened} width={300} position="bottom-end" shadow="md" withArrow trapFocus returnFocus closeOnEscape>
      <Popover.Target>{chip}</Popover.Target>
      <Popover.Dropdown aria-label={name}>{detail}</Popover.Dropdown>
    </Popover>
  );
}

function Lines({ title, lines, numbered, onOpen }: { title: string; lines: BriefLine[]; numbered: Map<string, { n: number; source: BriefSource }>; onOpen: (link: BriefLink) => void }) {
  return (
    <Box component="section">
      <Title order={4} mb={4}>
        {title}
      </Title>
      {lines.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nothing found in the records included
        </Text>
      ) : (
        <Stack component="ul" gap="xs" m={0} pl="md">
          {lines.map((line, i) => (
            <li key={i}>
              <Flex direction={{ base: "column", sm: "row" }} justify="space-between" align={{ base: "flex-start", sm: "baseline" }} gap="xs">
                {/* Plain text only: record text inside a line is never read as markup or a link. */}
                <Text size="sm">{line.text}</Text>
                <Group gap={4} wrap="wrap" style={{ flexShrink: 0 }}>
                  {line.sources.map((id) => {
                    const cited = numbered.get(id);
                    return cited ? <SourceChip key={id} n={cited.n} source={cited.source} onOpen={onOpen} /> : null;
                  })}
                </Group>
              </Flex>
            </li>
          ))}
        </Stack>
      )}
    </Box>
  );
}

function Ready({ brief, onOpen }: { brief: Brief; onOpen: (link: BriefLink) => void }) {
  // Chips are numbered in the order they are first read, not by the server's ids.
  const byId = new Map(brief.sources.map((s) => [s.id, s]));
  const numbered = new Map<string, { n: number; source: BriefSource }>();
  for (const id of LISTS.flatMap((list) => brief[list].flatMap((line) => line.sources))) {
    const source = byId.get(id);
    if (source && !numbered.has(id)) numbered.set(id, { n: numbered.size + 1, source });
  }

  const died = brief.deceased;
  return (
    <Stack gap="md">
      {died && (
        <Alert color="yellow" variant="light" icon={<TriangleAlert size={16} aria-hidden />}>
          This record says the patient {died.date ? `died on ${formatDate(died.date)}` : "has died"}. Check before preparing for a visit.
        </Alert>
      )}
      {brief.notIncluded.length > 0 && (
        <Alert color="yellow" variant="light" icon={<TriangleAlert size={16} aria-hidden />}>
          Not included: {brief.notIncluded.map((g) => `${SECTION_NAMES[g.section]} (${g.reason === "failed" ? "couldn't load" : "only partly read"})`).join(", ")}
        </Alert>
      )}
      {brief.littleData && <Text size="sm">This record has little recent data.</Text>}
      <Lines title={`Changed since ${formatDate(brief.since)}`} lines={brief.changes} numbered={numbered} onOpen={onOpen} />
      <Lines title="Open items" lines={brief.openItems} numbered={numbered} onOpen={onOpen} />
      {!died && <Lines title="Consider asking" lines={brief.ask} numbered={numbered} onOpen={onOpen} />}
      {brief.dropped > 0 && (
        <Text size="xs" c="dimmed">
          {brief.dropped === 1 ? "1 line removed because it couldn't" : `${brief.dropped} lines removed because they couldn't`} be matched to a record.
        </Text>
      )}
    </Stack>
  );
}

export function BriefPanel({ patientId, brief, onOpen }: { patientId: string; brief: UseQueryResult<Brief>; onOpen: (link: BriefLink) => void }) {
  const queryClient = useQueryClient();
  const preparing = brief.isFetching;
  const data = preparing ? undefined : brief.data;

  return (
    <Stack gap="md" maw={700}>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Title order={3}>Pre-visit brief</Title>
          {data && (
            <Text size="sm" c="dimmed">
              Prepared {new Date(data.preparedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · records as of {formatDate(data.asOf)}
            </Text>
          )}
        </div>
        <Button variant={brief.data ? "default" : "filled"} color="teal.9" disabled={preparing} onClick={() => void brief.refetch()}>
          {brief.data ? "Prepare again" : "Prepare brief"}
        </Button>
      </Group>

      {!brief.data && !preparing && !brief.isError && (
        <Text size="sm">
          Reads vital signs, active conditions and medications, allergies, encounters and immunizations, then lists what changed, what is open and what to ask.
        </Text>
      )}

      <Group gap="xs" wrap="nowrap" align="flex-start">
        <Info size={16} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
        <Text size="sm">Check sources. Supports, doesn't replace, clinical judgment.</Text>
      </Group>

      <VisuallyHidden role="status">{data && !brief.isError ? "The brief is ready." : ""}</VisuallyHidden>

      {preparing ? (
        <Stack gap="xs" align="flex-start">
          <Text size="sm">Reading the record…</Text>
          {[90, 75, 85, 60].map((w) => (
            <Skeleton key={w} height={16} width={`${w}%`} />
          ))}
          <Button variant="default" size="xs" onClick={() => void queryClient.cancelQueries({ queryKey: briefKey(patientId) })}>
            Cancel
          </Button>
        </Stack>
      ) : (
        <>
          {brief.isError && <SectionError title="Couldn't prepare the brief" message={errorMessage(brief.error)} onRetry={() => void brief.refetch()} />}
          {/* A failed second run keeps the earlier brief, which still shows when it was prepared. */}
          {data && <Ready brief={data} onOpen={onOpen} />}
        </>
      )}
    </Stack>
  );
}
