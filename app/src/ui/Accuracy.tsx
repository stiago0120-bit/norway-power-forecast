import { Card, Heading, SimpleGrid, Stack, Stat, Table, Text } from "@chakra-ui/react";
import { orePerKwh } from "../price";
import type { Forecast, ZoneId } from "../schema";
import { Legend } from "./Axis";
import { number, percent } from "./format";
import { TrackChart } from "./TrackChart";

type Props = { data: Forecast; zone: ZoneId; vat: boolean };

export function Accuracy({ data, zone: id, vat }: Props) {
  const zone = data.zones[id];
  const { scores, live } = data;
  const score = scores.zones[id];
  const factorOf = (z: ZoneId) => orePerKwh(data.nok_per_eur, vat ? data.zones[z].vat : 0);
  const factor = factorOf(id);
  const beforeVat = orePerKwh(data.nok_per_eur, 0);
  const facts = [
    {
      label: "Average miss per hour",
      value: `${number(score.mae * factor)} øre`,
      help: `when prices averaged ${number(score.mean_price * factor)} øre`,
    },
    {
      label: "Better than guessing",
      value: percent(score.improvement),
      help: `"same as yesterday" missed by ${number(score.mae_yesterday * factor)} øre`,
    },
    {
      label: "80% range held",
      value: percent(score.cover80),
      help: "of hours landed inside it",
    },
    {
      label: "Right direction",
      value: percent(score.direction_big_moves),
      help: "of larger moves up or down",
    },
  ];

  return (
    <Stack as="section" id="accuracy" gap="4">
      <Stack gap="1">
        <Heading as="h2" size="2xl">
          How accurate is it in {zone.city}?
        </Heading>
        <Text color="fg.muted">Tested on {scores.days} days the models were not tuned on.</Text>
      </Stack>
      <SimpleGrid columns={{ base: 2, lg: 4 }} gap="3">
        {facts.map(({ label, value, help }) => (
          <Card.Root key={label} size="sm">
            <Card.Body>
              <Stat.Root>
                <Stat.Label>{label}</Stat.Label>
                <Stat.ValueText textStyle="3xl">{value}</Stat.ValueText>
                <Stat.HelpText>{help}</Stat.HelpText>
              </Stat.Root>
            </Card.Body>
          </Card.Root>
        ))}
      </SimpleGrid>
      <SimpleGrid columns={{ base: 1, lg: 2 }} gap="4">
        <Card.Root>
          <Card.Header gap="2">
            <Card.Title as="h3">Last 30 days</Card.Title>
            <Legend
              keys={[
                { label: "Actual daily average", color: "fg", line: true },
                {
                  label: "Forecast from pre-auction data",
                  color: "colorPalette.solid",
                  line: true,
                },
                { label: "80% range", color: "colorPalette.muted" },
              ]}
            />
          </Card.Header>
          <Card.Body>
            <TrackChart
              days={zone.days.slice(-31)}
              factor={factor}
              title={`Forecast and actual daily average in ${zone.city}, last 30 days, øre/kWh`}
            />
          </Card.Body>
        </Card.Root>
        <Card.Root>
          <Card.Header>
            <Card.Title as="h3">All zones</Card.Title>
          </Card.Header>
          <Card.Body>
            <Table.ScrollArea>
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row bg="transparent">
                    <Table.ColumnHeader>Zone</Table.ColumnHeader>
                    {["Miss, øre", "Yesterday, øre", "Better by", "80% held"].map((h) => (
                      <Table.ColumnHeader key={h} textAlign="end">
                        {h}
                      </Table.ColumnHeader>
                    ))}
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {(Object.keys(scores.zones) as ZoneId[]).map((z) => {
                    const s = scores.zones[z];
                    return (
                      <Table.Row
                        key={z}
                        bg={z === id ? "colorPalette.subtle" : "transparent"}
                        fontWeight={z === id ? "semibold" : undefined}
                      >
                        <Table.Cell>{data.zones[z].city}</Table.Cell>
                        <Table.Cell textAlign="end">{(s.mae * factorOf(z)).toFixed(1)}</Table.Cell>
                        <Table.Cell textAlign="end">
                          {(s.mae_yesterday * factorOf(z)).toFixed(1)}
                        </Table.Cell>
                        <Table.Cell textAlign="end">{percent(s.improvement)}</Table.Cell>
                        <Table.Cell textAlign="end">{percent(s.cover80)}</Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table.Root>
            </Table.ScrollArea>
            <Text color="fg.muted" textStyle="xs" mt="4">
              Test period {scores.first_day} to {scores.last_day}, at today's exchange rate.{" "}
              {live.mae !== undefined && live.mae_yesterday !== undefined
                ? `Since launch: ${live.days} days logged before their auction, average miss ${(live.mae * beforeVat).toFixed(1)} øre before VAT against ${(live.mae_yesterday * beforeVat).toFixed(1)} for "same as yesterday".`
                : "Live forecasts are logged before each auction and will be scored here as prices come in."}
            </Text>
          </Card.Body>
        </Card.Root>
      </SimpleGrid>
    </Stack>
  );
}
