import {
  Box,
  Field,
  Heading,
  NativeSelect,
  NumberInput,
  SimpleGrid,
  Strong,
  Text,
} from "@chakra-ui/react";
import type { Window } from "../price";
import type { Plan } from "../schema";
import { clock } from "./format";

type Props = {
  value: Window;
  onChange: (value: Window) => void;
  plan: Plan | null;
  note: string;
};

export function Planner({ value, onChange, plan, note }: Props) {
  const set = (change: Partial<Window>) => onChange({ ...value, ...change });
  return (
    <Box as="section">
      <Heading as="h2" size="xl" mb="4">
        When should I use power?
      </Heading>
      <SimpleGrid columns={{ base: 2, md: 4 }} gap="4">
        <Amount
          label="Energy, kWh"
          value={value.kwh}
          min={1}
          max={200}
          set={(kwh) => set({ kwh })}
        />
        <Amount
          label="Hours in a row"
          value={value.hours}
          min={1}
          max={12}
          set={(hours) => set({ hours })}
        />
        <Clock label="Not before" value={value.from} first={0} set={(from) => set({ from })} />
        <Clock label="Done by" value={value.to} first={1} set={(to) => set({ to })} />
      </SimpleGrid>
      <Box bg="brand.subtle" rounded="lg" px="5" py="4" mt="5" textStyle="lg" aria-live="polite">
        {plan ? (
          <>
            Run it from{" "}
            <Strong>
              {clock(plan.start)} to {clock(plan.end)}
            </Strong>
            : about <Strong>{plan.cost.toFixed(2)} kr</Strong> for {value.kwh} kWh, against{" "}
            {plan.usual.toFixed(2)} kr at the day's average price.
          </>
        ) : (
          "That does not fit. Allow more time or fewer hours."
        )}
      </Box>
      <Text color="fg.muted" textStyle="sm" mt="2">
        {note}
      </Text>
    </Box>
  );
}

type AmountProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  set: (value: number) => void;
};

function Amount({ label, value, min, max, set }: AmountProps) {
  return (
    <Field.Root>
      <Field.Label>{label}</Field.Label>
      <NumberInput.Root
        w="full"
        defaultValue={String(value)}
        min={min}
        max={max}
        formatOptions={{ maximumFractionDigits: 0 }}
        onValueChange={({ valueAsNumber: n }) => {
          if (n >= min && n <= max) set(Math.round(n));
        }}
      >
        <NumberInput.Control />
        <NumberInput.Input bg="bg.panel" />
      </NumberInput.Root>
    </Field.Root>
  );
}

type ClockProps = { label: string; value: number; first: number; set: (value: number) => void };

function Clock({ label, value, first, set }: ClockProps) {
  return (
    <Field.Root>
      <Field.Label>{label}</Field.Label>
      <NativeSelect.Root>
        <NativeSelect.Field
          bg="bg.panel"
          value={value}
          onChange={(e) => set(Number(e.currentTarget.value))}
        >
          {Array.from({ length: 24 }, (_, i) => first + i).map((h) => (
            <option key={h} value={h}>
              {clock(h)}
            </option>
          ))}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
    </Field.Root>
  );
}
