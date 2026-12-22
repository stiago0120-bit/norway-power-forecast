import { Box, Heading, Strong, Table, Text } from "@chakra-ui/react";
import { average, orePerKwh } from "../price";
import type { Forecast, ZoneId } from "../schema";
import { number, percent } from "./format";
import { Legend, RangeChart } from "./RangeChart";

type Props = { data: Forecast; zone: ZoneId; vat: boolean };

export function Accuracy({ data, zone: id, vat }: Props) {
  const zone = data.zones[id];
  const { scores, live } = data;
  const score = scores.zones[id];
  const factorOf = (z: ZoneId) => orePerKwh(data.nok_per_eur, vat ? data.zones[z].vat : 0);
  const factor = factorOf(id);
  const beforeVat = orePerKwh(data.nok_per_eur, 0);
  const past = zone.days.slice(-31);
  const daily = (key: "mean" | "mean_low" | "mean_high") => past.map((d) => d[key] * factor);

  return (
    <Box as="section" id="accuracy">
      <Heading as="h2" size="xl" mb="3">
        How accurate is it?
      </Heading>
      <Text mb="5">
        Tested on {scores.days} days the models were not tuned on. In {zone.city} the forecast
        missed the hourly price by <Strong>{number(score.mae * factor)} øre</Strong> on average,
        when prices averaged {number(score.mean_price * factor)} øre. Assuming tomorrow repeats
        today missed by {number(score.mae_yesterday * factor)} øre, so the forecast is{" "}
        <Strong>{percent(score.improvement)} better</Strong>. The 80% range held the real price{" "}
        {percent(score.cover80)} of the time. It called the direction of larger price moves right{" "}
        {percent(score.direction_big_moves)} of the time.
      </Text>
      <Legend
        keys={[
          { label: "Actual daily average", color: "chart.actual" },
          { label: "Forecast from pre-auction data", color: "brand.solid" },
          { label: "80% range", color: "chart.band80", area: true },
        ]}
      />
      <RangeChart
        title={`Forecast and actual daily average in ${zone.city}, last 30 days, øre/kWh`}
        shape="line"
        low={daily("mean_low")}
        high={daily("mean_high")}
        forecast={daily("mean")}
        actual={past.map((d) => (d.actual ? average(d.actual) * factor : null))}
        labels={past
          .map((d, at) => ({ at, text: `${Number(d.day.slice(8))}/${Number(d.day.slice(5, 7))}` }))
          .filter(({ at }) => at > 0 && at % 5 === 0)}
      />
      <Table.ScrollArea mt="5">
        <Table.Root size="sm" fontVariantNumeric="tabular-nums">
          <Table.Header>
            <Table.Row bg="transparent">
              <Table.ColumnHeader>Zone</Table.ColumnHeader>
              {["Average miss, øre", "Same as yesterday", "Better by", "80% range held"].map(
                (h) => (
                  <Table.ColumnHeader key={h} textAlign="end">
                    {h}
                  </Table.ColumnHeader>
                ),
              )}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {(Object.keys(scores.zones) as ZoneId[]).map((z) => {
              const s = scores.zones[z];
              const on = z === id;
              return (
                <Table.Row
                  key={z}
                  bg={on ? "brand.subtle" : "transparent"}
                  fontWeight={on ? "semibold" : "normal"}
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
      <Text color="fg.muted" textStyle="sm" mt="3">
        Test period {scores.first_day} to {scores.last_day}, converted at today's exchange rate.{" "}
        {live.mae !== undefined && live.mae_yesterday !== undefined
          ? `Since launch: ${live.days} days logged before their auction, average miss ${(live.mae * beforeVat).toFixed(1)} øre before VAT against ${(live.mae_yesterday * beforeVat).toFixed(1)} for "same as yesterday".`
          : "Live forecasts are logged before each auction and will be scored here as prices come in."}
      </Text>
    </Box>
  );
}
