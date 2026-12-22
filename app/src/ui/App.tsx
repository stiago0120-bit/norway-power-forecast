import {
  Box,
  Container,
  DataList,
  Flex,
  Heading,
  HStack,
  Icon,
  Link,
  Progress,
  RadioCard,
  Stack,
  Switch,
  Tabs,
  Text,
} from "@chakra-ui/react";
import { type ReactNode, useState } from "react";
import { average, bestKnown, cheapestWindow, orePerKwh, type Window } from "../price";
import type { Forecast, Zone, ZoneId } from "../schema";
import { Accuracy } from "./Accuracy";
import { clock, dayName, modelName, number, osloDate, percent } from "./format";
import { Planner } from "./Planner";
import { type Key, Legend, RangeChart } from "./RangeChart";

const REPO = "https://github.com/stiago0120-bit/norway-power-forecast";
const HOUR_LABELS = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((at) => ({
  at,
  text: String(at).padStart(2, "0"),
}));

function savedZone(data: Forecast): ZoneId {
  const saved = localStorage.getItem("zone");
  return saved && saved in data.zones ? (saved as ZoneId) : "NO1";
}

export function App({ data }: { data: Forecast }) {
  const [id, setId] = useState<ZoneId>(() => savedZone(data));
  const [vat, setVat] = useState(true);
  const [window, setWindow] = useState<Window>({ hours: 4, kwh: 20, from: 0, to: 24 });
  const zone = data.zones[id];
  const days = zone.days.slice(-4);
  const [picked, setPicked] = useState(osloDate(1));
  const day = days.find((d) => d.day === picked) ?? days.at(-1);
  if (!day) return null;

  const factor = orePerKwh(data.nok_per_eur, vat ? zone.vat : 0);
  const ore = (price: number) => number(price * factor);
  const scaled = (prices: number[]) => prices.map((p) => p * factor);
  const prices = bestKnown(day);
  const settled = day.actual !== null;
  const mean = settled ? average(prices) : day.mean;
  const cheapest = prices.indexOf(Math.min(...prices));
  const dearest = prices.indexOf(Math.max(...prices));
  const plan = cheapestWindow(prices, window, factor);
  const score = data.scores.zones[id];
  const name = dayName(day.day);

  const facts: [string, string][] = [
    ["Cheapest hour", `${clock(cheapest)}, ${ore(Math.min(...prices))} øre`],
    ["Dearest hour", `${clock(dearest)}, ${ore(Math.max(...prices))} øre`],
    ...(settled
      ? []
      : ([
          ["Confidence", zone.confidence],
          ["Typical error per hour", `${ore(zone.typical_error)} øre`],
        ] satisfies [string, string][])),
    ["Reservoirs", `${percent(zone.reservoir[0] ?? 0)} full`],
  ];
  const keys: Key[] = [
    ...(settled ? [{ label: "Actual price", color: "chart.actual" }] : []),
    { label: "Forecast", color: "brand.solid" },
    { label: "50% range", color: "chart.band50", area: true },
    { label: "80% range", color: "chart.band80", area: true },
    { label: "Cheapest window", color: "brand.solid", area: true, opacity: 0.25 },
  ];

  return (
    <Container maxW="4xl" py="5">
      <Flex as="header" justify="space-between" align="center" wrap="wrap" gap="3" mb="7">
        <HStack fontWeight="bold" textStyle="lg">
          <Icon color="brand.fg" boxSize="5">
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M9 1 3 9h4l-1 6 7-9H9z" />
            </svg>
          </Icon>
          Powercast
        </HStack>
        <HStack as="nav" gap="5">
          <Link href="#accuracy">Accuracy</Link>
          <Link href="report.html">Report</Link>
          <Link href={REPO}>Code</Link>
        </HStack>
      </Flex>

      <Stack as="main" gap="14">
        <Box as="section">
          <RadioCard.Root
            size="sm"
            variant="solid"
            value={id}
            onValueChange={({ value }) => {
              if (!value) return;
              setId(value as ZoneId);
              localStorage.setItem("zone", value);
            }}
          >
            <RadioCard.Label srOnly>Price zone</RadioCard.Label>
            <Flex wrap="wrap" gap="2">
              {Object.entries(data.zones).map(([key, z]) => (
                <RadioCard.Item key={key} value={key} flex="none" cursor="pointer">
                  <RadioCard.ItemHiddenInput />
                  <RadioCard.ItemControl py="2" px="3" gap="2" alignItems="baseline">
                    <RadioCard.ItemText>{z.city}</RadioCard.ItemText>
                    <Text textStyle="xs" opacity={0.75}>
                      {key}
                    </Text>
                  </RadioCard.ItemControl>
                </RadioCard.Item>
              ))}
            </Flex>
          </RadioCard.Root>

          <Flex justify="space-between" align="center" wrap="wrap" gap="3" mt="4">
            <Tabs.Root value={day.day} onValueChange={({ value }) => setPicked(value)} size="sm">
              <Tabs.List>
                {days.map((d) => (
                  <Tabs.Trigger
                    key={d.day}
                    value={d.day}
                    aria-controls="day"
                    px={{ base: "2", md: "4" }}
                  >
                    {dayName(d.day).short}
                    {!d.actual && (
                      <Text as="span" textStyle="xs" color="fg.muted" hideBelow="sm">
                        forecast
                      </Text>
                    )}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
            </Tabs.Root>
            <Switch.Root checked={vat} onCheckedChange={({ checked }) => setVat(checked)}>
              <Switch.HiddenInput />
              <Switch.Control />
              <Switch.Label>Include VAT</Switch.Label>
            </Switch.Root>
          </Flex>

          <Box id="day" role="tabpanel" aria-label={name.long}>
            <Flex justify="space-between" wrap="wrap" gap="6" my="6">
              <Box>
                <Heading as="h1" size="md">
                  {name.long} in {zone.city}
                </Heading>
                <Text
                  fontSize={{ base: "4xl", md: "5xl" }}
                  fontWeight="bold"
                  lineHeight="1.2"
                  letterSpacing="tight"
                >
                  {ore(mean)}{" "}
                  <Text
                    as="span"
                    textStyle="md"
                    fontWeight="normal"
                    letterSpacing="normal"
                    color="fg.muted"
                  >
                    øre/kWh on average
                  </Text>
                </Text>
                <Text color="fg.muted" textStyle="sm">
                  {settled
                    ? `The price is set. From data available before the auction the model says ${ore(day.mean)}, ${ore(Math.abs(day.mean - mean))} øre too ${day.mean > mean ? "high" : "low"}.`
                    : `80% likely to land between ${ore(day.mean_low)} and ${ore(day.mean_high)}.`}
                </Text>
              </Box>
              <DataList.Root orientation="horizontal" gap="1.5" minW="64">
                {facts.map(([label, value]) => (
                  <DataList.Item key={label} justifyContent="space-between">
                    <DataList.ItemLabel>{label}</DataList.ItemLabel>
                    <DataList.ItemValue flex="none" fontWeight="semibold">
                      {value}
                    </DataList.ItemValue>
                  </DataList.Item>
                ))}
              </DataList.Root>
            </Flex>
            <Legend keys={keys} />
            <RangeChart
              title={`Hourly price in ${zone.city}, ${name.long}, øre/kWh`}
              shape="steps"
              low={scaled(day.q10)}
              high={scaled(day.q90)}
              innerLow={scaled(day.q25)}
              innerHigh={scaled(day.q75)}
              forecast={scaled(day.forecast)}
              actual={scaled(day.actual ?? [])}
              labels={HOUR_LABELS}
              highlight={plan}
              describe={(h) =>
                [
                  `${clock(h)} to ${clock(h + 1)}:`,
                  day.actual && `price ${ore(day.actual[h] ?? 0)},`,
                  `forecast ${ore(day.forecast[h] ?? 0)},`,
                  `80% range ${ore(day.q10[h] ?? 0)} to ${ore(day.q90[h] ?? 0)} øre/kWh`,
                ]
                  .filter(Boolean)
                  .join(" ")
              }
            />
          </Box>
        </Box>

        <Planner
          value={window}
          onChange={setWindow}
          plan={plan}
          note={
            settled
              ? "Based on prices already set for this day."
              : `Based on the forecast. In testing, running in the 4 hours the forecast ranked cheapest captured ${percent(score.saving / score.saving_perfect)} of the saving possible in ${zone.city} with perfect knowledge.`
          }
        />
        <Accuracy data={data} zone={id} vat={vat} />
        <Method zone={zone} />
      </Stack>
      <Footer issued={data.issued} />
    </Container>
  );
}

function Method({ zone }: { zone: Zone }) {
  const weights = Object.entries(zone.weights).sort(([, a], [, b]) => b - a);
  return (
    <Box as="section">
      <Heading as="h2" size="xl" mb="3">
        How it works
      </Heading>
      <Text mb="3">
        Norway's power prices are set once a day in an auction at noon, and published around 13:00
        for the next day. Powercast forecasts the first day that has not been auctioned yet. Six
        models each make a forecast from past prices, prices in Germany, Denmark and the
        Netherlands, reservoir levels, and weather forecasts. They are weighted by how well they
        have done lately. The range comes from the size of past errors and is checked against what
        happened.
      </Text>
      <Text mb="6">
        Prices exclude grid tariffs, supplier fees and government support.{" "}
        <Link href="report.html" variant="underline" color="brand.fg">
          Read the full report.
        </Link>
      </Text>
      <Text color="fg.muted" textStyle="sm" mb="2">
        How much each model counts in {zone.city} now
      </Text>
      <Stack gap="2">
        {weights.map(([model, weight]) => (
          <Progress.Root key={model} value={weight * 100} size="sm">
            <HStack gap="4">
              <Progress.Label w="40" flex="none" fontWeight="normal">
                {modelName(model)}
              </Progress.Label>
              <Progress.Track flex="1">
                <Progress.Range />
              </Progress.Track>
              <Progress.ValueText w="10" textAlign="end">
                {percent(weight)}
              </Progress.ValueText>
            </HStack>
          </Progress.Root>
        ))}
      </Stack>
    </Box>
  );
}

const Source = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} variant="underline" color="brand.fg">
    {children}
  </Link>
);

function Footer({ issued }: { issued: string }) {
  const updated = new Date(issued).toLocaleString("en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/Oslo",
  });
  return (
    <Stack as="footer" gap="3" mt="14" py="6" borderTopWidth="1px" color="fg.muted" textStyle="sm">
      <Text>
        Electricity prices from{" "}
        <Source href="https://www.hvakosterstrommen.no">Hva koster strømmen.no</Source>.
        Neighbouring prices from Bundesnetzagentur |{" "}
        <Source href="https://www.smard.de">SMARD.de</Source> via{" "}
        <Source href="https://energy-charts.info">Energy-Charts</Source> (CC BY 4.0). Reservoir
        levels from <Source href="https://www.nve.no">NVE</Source>. Weather from{" "}
        <Source href="https://open-meteo.com">Open-Meteo</Source> (CC BY 4.0).
      </Text>
      <Text>Updated {updated} Oslo time.</Text>
      <Text>A forecast, not advice. By Santiago Jensen Castellanos.</Text>
    </Stack>
  );
}
