import { Box, chakra, HStack, Text } from "@chakra-ui/react";
import { type PointerEvent, useState } from "react";
import { number } from "./format";

export type Series = {
  low: number[];
  high: number[];
  innerLow?: number[];
  innerHigh?: number[];
  forecast: number[];
  actual: (number | null)[];
};

type Props = Series & {
  title: string;
  /** Steps for hours, a line for daily averages. */
  shape: "steps" | "line";
  labels: { at: number; text: string }[];
  highlight?: { start: number; end: number } | null;
  describe?: (index: number) => string;
};

const WIDTH = 860;
const LEFT = 48;
const RIGHT = 8;
const TOP = 10;
const BOTTOM = 30;

function ticks(low: number, high: number): number[] {
  const raw = (high - low) / 4 || 1;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * base).find((s) => s >= raw) ?? raw;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

export function RangeChart(props: Props) {
  const { low, high, innerLow, innerHigh, forecast, actual, shape, labels, highlight } = props;
  const [hovered, setHovered] = useState<number | null>(null);
  const steps = shape === "steps";
  const count = forecast.length;
  const height = steps ? 330 : 230;
  const known = actual.filter((v) => v !== null);
  const scale = ticks(Math.min(0, ...low, ...known), Math.max(...high, ...known));
  const bottom = scale[0] ?? 0;
  const top = scale.at(-1) ?? 1;
  const plot = height - TOP - BOTTOM;
  const x = (i: number) => LEFT + ((WIDTH - LEFT - RIGHT) * i) / (steps ? count : count - 1);
  const y = (v: number) => TOP + plot * (1 - (v - bottom) / (top - bottom));

  const points = (values: (number | null)[]) =>
    values.flatMap((v, i) => {
      if (v === null) return [];
      const at = (px: number) => `${px.toFixed(1)},${y(v).toFixed(1)}`;
      return steps ? [at(x(i)), at(x(i + 1))] : [at(x(i))];
    });
  const band = (a: number[], b: number[]) => [...points(a), ...points(b).reverse()].join(" ");

  const onPointer = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * WIDTH;
    const i = Math.floor(((px - LEFT) / (WIDTH - LEFT - RIGHT)) * count);
    setHovered(i >= 0 && i < count ? i : null);
  };

  return (
    <Box>
      <chakra.svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-label={props.title}
        display="block"
        w="full"
        touchAction="pan-y"
        fontSize={{ base: "22px", md: "12px" }}
        onPointerMove={props.describe && onPointer}
        onPointerDown={props.describe && onPointer}
        onPointerLeave={() => setHovered(null)}
      >
        {scale.map((v) => (
          <g key={v}>
            <chakra.line
              x1={LEFT}
              x2={WIDTH - RIGHT}
              y1={y(v)}
              y2={y(v)}
              stroke={v === 0 ? "fg.muted" : "border"}
            />
            <chakra.text x={LEFT - 7} y={y(v) + 4} textAnchor="end" fill="fg.muted">
              {number(v)}
            </chakra.text>
          </g>
        ))}
        <chakra.polygon points={band(low, high)} fill="chart.band80" />
        {innerLow && innerHigh && (
          <chakra.polygon points={band(innerLow, innerHigh)} fill="chart.band50" />
        )}
        {highlight && (
          <chakra.rect
            x={x(highlight.start)}
            width={x(highlight.end) - x(highlight.start)}
            y={TOP}
            height={plot}
            fill="brand.solid"
            opacity={0.14}
          />
        )}
        {hovered !== null && (
          <chakra.rect
            x={x(hovered)}
            width={x(1) - x(0)}
            y={TOP}
            height={plot}
            fill="fg"
            opacity={0.08}
          />
        )}
        <chakra.polyline
          points={points(forecast).join(" ")}
          fill="none"
          stroke="brand.solid"
          strokeWidth={2.5}
          strokeLinejoin="round"
        />
        {known.length > 0 && (
          <chakra.polyline
            points={points(actual).join(" ")}
            fill="none"
            stroke="chart.actual"
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
        )}
        {labels.map(({ at, text }) => (
          <chakra.text
            key={at}
            x={x(at)}
            y={height - 8}
            textAnchor={x(at) > WIDTH - 30 ? "end" : "middle"}
            fill="fg.muted"
          >
            {text}
          </chakra.text>
        ))}
      </chakra.svg>
      {props.describe && (
        <Text color="fg.muted" textStyle="sm" minH="6" mt="1">
          {hovered === null ? "Point at the chart to read an hour." : props.describe(hovered)}
        </Text>
      )}
    </Box>
  );
}

export type Key = { label: string; color: string; area?: boolean; opacity?: number };

export function Legend({ keys }: { keys: Key[] }) {
  return (
    <HStack wrap="wrap" gapX="4" gapY="1" color="fg.muted" textStyle="sm" mb="2">
      {keys.map((k) => (
        <HStack key={k.label} gap="2">
          <Box w="18px" h={k.area ? "12px" : "3px"} bg={k.color} opacity={k.opacity} />
          {k.label}
        </HStack>
      ))}
    </HStack>
  );
}
