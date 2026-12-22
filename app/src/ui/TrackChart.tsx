import { chakra } from "@chakra-ui/react";
import { average } from "../price";
import type { Day } from "../schema";
import { Axis } from "./Axis";
import { LEFT, RIGHT, verticalScale, WIDTH } from "./svg";

const HEIGHT = 260;

/** Daily averages: forecast with its 80% range against what the auction decided. */
export function TrackChart({
  days,
  factor,
  title,
}: {
  days: Day[];
  factor: number;
  title: string;
}) {
  const low = days.map((d) => d.mean_low * factor);
  const high = days.map((d) => d.mean_high * factor);
  const forecast = days.map((d) => d.mean * factor);
  const actual = days.flatMap((d) => (d.actual ? [average(d.actual) * factor] : []));
  const { values, y } = verticalScale(
    Math.min(...low, ...actual),
    Math.max(...high, ...actual),
    HEIGHT,
  );
  const x = (i: number) => LEFT + ((WIDTH - LEFT - RIGHT) * i) / (days.length - 1);
  const points = (line: number[]) => line.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);

  return (
    <chakra.svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={title}
      display="block"
      w="full"
      fontSize={{ base: "22px", md: "13px", lg: "20px" }}
    >
      <Axis values={values} y={y} />
      <chakra.polygon
        points={[...points(low), ...points(high).reverse()].join(" ")}
        fill="colorPalette.solid"
        opacity={0.18}
      />
      <chakra.polyline
        points={points(forecast).join(" ")}
        fill="none"
        stroke="colorPalette.solid"
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      <chakra.polyline
        points={points(actual).join(" ")}
        fill="none"
        stroke="fg"
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      {days.map(
        (d, i) =>
          i % 5 === 0 &&
          i > 0 && (
            <chakra.text
              key={d.day}
              x={x(i)}
              y={HEIGHT - 8}
              textAnchor={i === days.length - 1 ? "end" : "middle"}
              fill="fg.muted"
            >
              {Number(d.day.slice(8))}/{Number(d.day.slice(5, 7))}
            </chakra.text>
          ),
      )}
    </chakra.svg>
  );
}
