import { Button, Card, HStack, Slider, Stack, Stat, Text } from "@chakra-ui/react";
import { LuBath, LuCar, LuWashingMachine } from "react-icons/lu";
import type { Window } from "../price";
import type { Plan } from "../schema";
import { clock } from "./format";

const PRESETS = [
  { label: "Car", icon: <LuCar />, kwh: 40, hours: 5 },
  { label: "Water heater", icon: <LuBath />, kwh: 8, hours: 4 },
  { label: "Laundry", icon: <LuWashingMachine />, kwh: 2, hours: 2 },
];

type Props = {
  value: Window;
  onChange: (value: Window) => void;
  plan: Plan | null;
  note: string;
};

export function Planner({ value, onChange, plan, note }: Props) {
  const set = (change: Partial<Window>) => onChange({ ...value, ...change });
  return (
    <Card.Root h="full">
      <Card.Header>
        <Card.Title as="h2">When to use power</Card.Title>
        <HStack wrap="wrap" gap="2" mt="2">
          {PRESETS.map(({ label, icon, kwh, hours }) => {
            const on = value.kwh === kwh && value.hours === hours;
            return (
              <Button
                key={label}
                size="xs"
                variant={on ? "solid" : "subtle"}
                aria-pressed={on}
                onClick={() => set({ kwh, hours })}
              >
                {icon}
                {label}
              </Button>
            );
          })}
        </HStack>
      </Card.Header>
      <Card.Body gap="6">
        <Range
          label="Energy"
          text={`${value.kwh} kWh`}
          value={[value.kwh]}
          min={1}
          max={100}
          set={([kwh = value.kwh]) => set({ kwh })}
        />
        <Range
          label="Hours in a row"
          text={`${value.hours} h`}
          value={[value.hours]}
          min={1}
          max={12}
          set={([hours = value.hours]) => set({ hours })}
        />
        <Range
          label="Allowed between"
          text={`${clock(value.from)} to ${clock(value.to)}`}
          value={[value.from, value.to]}
          min={0}
          max={24}
          gap={1}
          set={([from = value.from, to = value.to]) => set({ from, to })}
        />
        <Stack
          bg="colorPalette.subtle"
          color="colorPalette.fg"
          rounded="lg"
          p="4"
          gap="1"
          mt="auto"
          aria-live="polite"
        >
          {plan ? (
            <Stat.Root>
              <Stat.Label color="inherit">Best time</Stat.Label>
              <Stat.ValueText textStyle="3xl">
                {clock(plan.start)} to {clock(plan.end)}
              </Stat.ValueText>
              <Stat.HelpText color="inherit">
                About {plan.cost.toFixed(2)} kr, against {plan.usual.toFixed(2)} kr at the day's
                average price
              </Stat.HelpText>
            </Stat.Root>
          ) : (
            <Text>That does not fit. Allow more time or fewer hours.</Text>
          )}
        </Stack>
        <Text color="fg.muted" textStyle="xs">
          {note}
        </Text>
      </Card.Body>
    </Card.Root>
  );
}

type RangeProps = {
  label: string;
  text: string;
  value: number[];
  min: number;
  max: number;
  gap?: number;
  set: (value: number[]) => void;
};

function Range({ label, text, value, min, max, gap, set }: RangeProps) {
  return (
    <Slider.Root
      value={value}
      min={min}
      max={max}
      minStepsBetweenThumbs={gap}
      onValueChange={(e) => set(e.value)}
      aria-label={value.length > 1 ? ["Earliest start", "Latest end"] : [label]}
    >
      <HStack justify="space-between">
        <Slider.Label>{label}</Slider.Label>
        <Text textStyle="sm" fontWeight="semibold">
          {text}
        </Text>
      </HStack>
      <Slider.Control>
        <Slider.Track>
          <Slider.Range />
        </Slider.Track>
        <Slider.Thumbs />
      </Slider.Control>
    </Slider.Root>
  );
}
