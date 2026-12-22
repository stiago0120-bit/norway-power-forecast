import { Box, chakra, HStack } from "@chakra-ui/react";
import { number } from "./format";
import { LEFT, RIGHT, WIDTH } from "./svg";

export function Axis({ values, y }: { values: number[]; y: (v: number) => number }) {
  return values.map((v) => (
    <g key={v}>
      <chakra.line
        x1={LEFT}
        x2={WIDTH - RIGHT}
        y1={y(v)}
        y2={y(v)}
        stroke={v === 0 ? "fg.subtle" : "border.muted"}
      />
      <chakra.text x={LEFT - 8} y={y(v) + 4} textAnchor="end" fill="fg.muted">
        {number(v)}
      </chakra.text>
    </g>
  ));
}

export type Key = { label: string; color: string; line?: boolean };

export function Legend({ keys }: { keys: Key[] }) {
  return (
    <HStack wrap="wrap" gapX="4" gapY="1" color="fg.muted" textStyle="xs">
      {keys.map((k) => (
        <HStack key={k.label} gap="1.5">
          <Box w={k.line ? "4" : "2.5"} h={k.line ? "0.5" : "2.5"} rounded="xs" bg={k.color} />
          {k.label}
        </HStack>
      ))}
    </HStack>
  );
}
