import {
  Badge,
  Box,
  Card,
  Container,
  Flex,
  Grid,
  Heading,
  HStack,
  Icon,
  IconButton,
  Link,
  Progress,
  SegmentGroup,
  SimpleGrid,
  Stack,
  Stat,
  Switch,
  Text,
} from "@chakra-ui/react";
import { useTheme } from "next-themes";
import { type ReactNode, useState } from "react";
import { LuMoon, LuSun, LuZap } from "react-icons/lu";
import { average, bestKnown, cheapestWindow, hourTones, orePerKwh, type Window } from "../price";
import type { Forecast, Zone, ZoneId } from "../schema";
import { Accuracy } from "./Accuracy";
import { type Key, Legend } from "./Axis";
import { clock, dayName, modelName, number, osloDate, percent } from "./format";
import { HourChart } from "./HourChart";
import { Planner } from "./Planner";
import { ZoneCards } from "./ZoneCards";

const REPO = "https://github.com/stiago0120-bit/norway-power-forecast";
const CONFIDENCE = { High: "green", Medium: "yellow", Low: "orange" };

function savedZone(data: Forecast): ZoneId {
  const saved = localStorage.getItem("zone");
  return saved && saved in data.zones ? (saved as ZoneId) : "NO1";
}

export function App({ data }: { data: Forecast }) {
  const [id, setId] = useState<ZoneId>(() => savedZone(data));
  const [vat, setVat] = useState(true);
  const [window, setWindow] = useState<Window>({ hours: 5, kwh: 40, from: 0, to: 24 });
  const [picked, setPicked] = useState(osloDate(1));
  const [hour, setHour] = useState<number | null>(null);
  const zone = data.zones[id];
  const days = zone.days.slice(-3);
  const day = days.find((d) => d.day === picked) ?? days.at(-1);
  if (!day) return null;

  const factor = orePerKwh(data.nok_per_eur, vat ? zone.vat : 0);
  const ore = (price: number) => number(price * factor);
  const prices = bestKnown(day);
  const settled = day.actual !== null;
  const mean = settled ? average(prices) : day.mean;
  const [lowest, highest] = [Math.min(...prices), Math.max(...prices)];
  const plan = cheapestWindow(prices, window, factor);
  const score = data.scores.zones[id];
  const name = dayName(day.day);
  const flat = hourTones(prices).every((t) => t === "normal");

  const keys: Key[] = [
    ...(flat
      ? [{ label: "Similar price all day", color: "price.normal" }]
      : [
          { label: "Cheap", color: "price.cheap" },
          { label: "Middle", color: "price.normal" },
          { label: "Expensive", color: "price.dear" },
        ]),
    { label: settled ? "Model forecast" : "80% range", color: "fg", line: true },
    { label: "Best time to use power", color: "colorPalette.muted" },
  ];
  const readout =
    hour === null
      ? "Point at an hour for details"
      : [
          `${clock(hour)} to ${clock(hour + 1)}:`,
          settled && `price ${ore(prices[hour] ?? 0)},`,
          `forecast ${ore(day.forecast[hour] ?? 0)},`,
          `80% range ${ore(day.q10[hour] ?? 0)} to ${ore(day.q90[hour] ?? 0)} øre`,
        ]
          .filter(Boolean)
          .join(" ");

  return (
    <>
      <TopBar />
      <Container maxW="6xl" py={{ base: "6", md: "10" }}>
        <Stack as="main" gap={{ base: "10", md: "14" }}>
          <Stack gap="5">
            <Flex justify="space-between" align="end" wrap="wrap" gap="4">
              <Stack gap="1">
                <Heading as="h1" size={{ base: "3xl", md: "4xl" }} letterSpacing="tight">
                  {name.short}'s electricity price
                </Heading>
                <Text color="fg.muted">
                  {name.date}. {settled ? "Set by the auction." : "Forecast before the auction."}
                </Text>
              </Stack>
              <HStack gap="4" wrap="wrap">
                <Switch.Root
                  size="sm"
                  checked={vat}
                  onCheckedChange={({ checked }) => setVat(checked)}
                >
                  <Switch.HiddenInput />
                  <Switch.Control />
                  <Switch.Label>Include VAT</Switch.Label>
                </Switch.Root>
                <SegmentGroup.Root
                  aria-label="Day"
                  value={day.day}
                  onValueChange={({ value }) => value && setPicked(value)}
                >
                  <SegmentGroup.Indicator />
                  <SegmentGroup.Items
                    items={days.map((d) => ({ value: d.day, label: dayName(d.day).short }))}
                  />
                </SegmentGroup.Root>
              </HStack>
            </Flex>
            <ZoneCards
              data={data}
              day={day.day}
              vat={vat}
              value={id}
              onChange={(next) => {
                setId(next);
                localStorage.setItem("zone", next);
              }}
            />

            <Grid templateColumns={{ base: "minmax(0, 1fr)", lg: "minmax(0, 2fr) 1fr" }} gap="4">
              <Card.Root>
                <Card.Header>
                  <HStack justify="space-between" wrap="wrap">
                    <Card.Title as="h2">{zone.city}, hour by hour</Card.Title>
                    {settled ? (
                      <Badge colorPalette="gray">Price set</Badge>
                    ) : (
                      <Badge colorPalette={CONFIDENCE[zone.confidence]}>
                        {zone.confidence} confidence
                      </Badge>
                    )}
                  </HStack>
                </Card.Header>
                <Card.Body gap="5">
                  <SimpleGrid columns={{ base: 2, md: 4 }} gap="4">
                    <Fact
                      label="Average"
                      value={ore(mean)}
                      help={
                        settled
                          ? `model said ${ore(day.mean)}`
                          : `80% likely ${ore(day.mean_low)} to ${ore(day.mean_high)}`
                      }
                    />
                    <Fact
                      label="Cheapest"
                      value={ore(lowest)}
                      help={`at ${clock(prices.indexOf(lowest))}`}
                    />
                    <Fact
                      label="Most expensive"
                      value={ore(highest)}
                      help={`at ${clock(prices.indexOf(highest))}`}
                    />
                    {settled ? (
                      <Fact
                        label="Model missed by"
                        value={ore(Math.abs(day.mean - mean))}
                        help={`too ${day.mean > mean ? "high" : "low"} on the average`}
                      />
                    ) : (
                      <Fact
                        label="Typical miss"
                        value={ore(zone.typical_error)}
                        help="per hour on days like this"
                      />
                    )}
                  </SimpleGrid>
                  <Legend keys={keys} />
                  <Box>
                    <HourChart
                      day={day}
                      factor={factor}
                      title={`Price per hour in ${zone.city}, ${name.date}, øre/kWh`}
                      plan={plan}
                      selected={hour}
                      onSelect={setHour}
                    />
                    <Text textStyle="sm" color="fg.muted" minH="6" mt="2">
                      {readout}
                    </Text>
                  </Box>
                </Card.Body>
              </Card.Root>
              <Planner
                value={window}
                onChange={setWindow}
                plan={plan}
                note={
                  settled
                    ? "Based on prices already set for this day."
                    : `Based on the forecast. In testing, using the 4 hours it ranked cheapest gave ${percent(score.saving / score.saving_perfect)} of the largest possible saving in ${zone.city}.`
                }
              />
            </Grid>
          </Stack>

          <Accuracy data={data} zone={id} vat={vat} />
          <Method zone={zone} />
        </Stack>
      </Container>
      <Footer issued={data.issued} />
    </>
  );
}

function Fact({ label, value, help }: { label: string; value: string; help: string }) {
  return (
    <Stat.Root>
      <Stat.Label>{label}</Stat.Label>
      <Stat.ValueText alignItems="baseline">
        {value}
        <Stat.ValueUnit>øre</Stat.ValueUnit>
      </Stat.ValueText>
      <Stat.HelpText>{help}</Stat.HelpText>
    </Stat.Root>
  );
}

function TopBar() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  return (
    <Box
      as="header"
      position="sticky"
      top="0"
      zIndex="docked"
      bg="bg.panel"
      borderBottomWidth="1px"
    >
      <Container maxW="6xl">
        <Flex h="14" align="center" justify="space-between">
          <HStack fontWeight="bold" textStyle="lg" gap="2">
            <Flex boxSize="7" rounded="md" bg="colorPalette.solid" align="center" justify="center">
              <Icon color="colorPalette.contrast" size="sm">
                <LuZap />
              </Icon>
            </Flex>
            Powercast
          </HStack>
          <HStack as="nav" gap={{ base: "3", md: "5" }} textStyle="sm">
            <Link href="#accuracy">Accuracy</Link>
            <Link href="report.html">Report</Link>
            <Link href={REPO}>Code</Link>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={dark ? "Use light mode" : "Use dark mode"}
              onClick={() => setTheme(dark ? "light" : "dark")}
            >
              {dark ? <LuSun /> : <LuMoon />}
            </IconButton>
          </HStack>
        </Flex>
      </Container>
    </Box>
  );
}

function Method({ zone }: { zone: Zone }) {
  const weights = Object.entries(zone.weights).sort(([, a], [, b]) => b - a);
  return (
    <SimpleGrid as="section" columns={{ base: 1, lg: 2 }} gap={{ base: "6", lg: "10" }}>
      <Stack gap="3">
        <Heading as="h2" size="2xl">
          How it works
        </Heading>
        <Text>
          Norway's power prices are set once a day in an auction at noon, and published around 13:00
          for the next day. Powercast forecasts the first day that has not been auctioned yet.
        </Text>
        <Text>
          Six models each make a forecast from past prices, prices in Germany, Denmark and the
          Netherlands, reservoir levels, and weather forecasts. They are weighted by how well they
          have done lately. The range comes from the size of past errors and is checked against what
          happened.
        </Text>
        <Text>
          Prices exclude grid tariffs, supplier fees and government support.{" "}
          <Link href="report.html" variant="underline" colorPalette="blue">
            Read the full report.
          </Link>
        </Text>
      </Stack>
      <Card.Root>
        <Card.Header>
          <Card.Title as="h3">How much each model counts in {zone.city}</Card.Title>
          <Card.Description>
            Reservoirs there are {percent(zone.reservoir[0] ?? 0)} full.
          </Card.Description>
        </Card.Header>
        <Card.Body gap="3">
          {weights.map(([model, weight]) => (
            <Progress.Root key={model} value={weight * 100} size="sm">
              <HStack gap="4">
                <Progress.Label w="40" flex="none" fontWeight="normal">
                  {modelName(model)}
                </Progress.Label>
                <Progress.Track flex="1" rounded="full">
                  <Progress.Range />
                </Progress.Track>
                <Progress.ValueText w="10" textAlign="end">
                  {percent(weight)}
                </Progress.ValueText>
              </HStack>
            </Progress.Root>
          ))}
        </Card.Body>
      </Card.Root>
    </SimpleGrid>
  );
}

const Source = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} variant="underline">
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
    <Box as="footer" bg="bg.panel" borderTopWidth="1px" color="fg.muted" textStyle="sm">
      <Container maxW="6xl" py="8">
        <Stack gap="2">
          <Text>
            Updated {updated} Oslo time. A forecast, not advice. By Santiago Jensen Castellanos.
          </Text>
          <Text>
            Electricity prices from{" "}
            <Source href="https://www.hvakosterstrommen.no">Hva koster strømmen.no</Source>.
            Neighbouring prices from Bundesnetzagentur |{" "}
            <Source href="https://www.smard.de">SMARD.de</Source> via{" "}
            <Source href="https://energy-charts.info">Energy-Charts</Source> (CC BY 4.0). Reservoir
            levels from <Source href="https://www.nve.no">NVE</Source>. Weather from{" "}
            <Source href="https://open-meteo.com">Open-Meteo</Source> (CC BY 4.0).
          </Text>
        </Stack>
      </Container>
    </Box>
  );
}
