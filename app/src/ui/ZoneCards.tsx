import { Badge, HStack, RadioCard, SimpleGrid, Text } from "@chakra-ui/react";
import { LuArrowDown, LuArrowUp } from "react-icons/lu";
import { average, bestKnown, orePerKwh } from "../price";
import type { Forecast, ZoneId } from "../schema";
import { number } from "./format";

type Props = {
  data: Forecast;
  day: string;
  vat: boolean;
  value: ZoneId;
  onChange: (zone: ZoneId) => void;
};

/** All five zones side by side for the chosen day. Picking one opens it below. */
export function ZoneCards({ data, day, vat, value, onChange }: Props) {
  return (
    <RadioCard.Root
      value={value}
      onValueChange={({ value: next }) => next && onChange(next as ZoneId)}
    >
      <RadioCard.Label srOnly>Price zone</RadioCard.Label>
      <SimpleGrid columns={{ base: 2, md: 5 }} gap="3">
        {(Object.keys(data.zones) as ZoneId[]).map((id) => {
          const zone = data.zones[id];
          const factor = orePerKwh(data.nok_per_eur, vat ? zone.vat : 0);
          const at = zone.days.findIndex((d) => d.day === day);
          const mean = (i: number) => {
            const d = zone.days[i];
            return d ? average(bestKnown(d)) * factor : Number.NaN;
          };
          const change = mean(at) - mean(at - 1);
          const up = change > 0;
          return (
            <RadioCard.Item key={id} value={id} bg="bg.panel" cursor="pointer" shadow="xs">
              <RadioCard.ItemHiddenInput />
              <RadioCard.ItemControl p="4">
                <RadioCard.ItemContent gap="1">
                  <HStack justify="space-between" w="full">
                    <RadioCard.ItemText fontWeight="medium">{zone.city}</RadioCard.ItemText>
                    <Text textStyle="xs" color="fg.muted">
                      {id}
                    </Text>
                  </HStack>
                  <Text textStyle="3xl" fontWeight="bold" lineHeight="1.15">
                    {number(mean(at))}
                    <Text as="span" textStyle="xs" fontWeight="normal" color="fg.muted" ml="1">
                      øre
                    </Text>
                  </Text>
                  <Badge colorPalette={up ? "red" : "green"} variant="subtle" size="sm">
                    {up ? <LuArrowUp aria-label="up" /> : <LuArrowDown aria-label="down" />}
                    {number(Math.abs(change))} from day before
                  </Badge>
                </RadioCard.ItemContent>
              </RadioCard.ItemControl>
            </RadioCard.Item>
          );
        })}
      </SimpleGrid>
    </RadioCard.Root>
  );
}
