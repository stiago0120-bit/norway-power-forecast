import { chakra } from "@chakra-ui/react";
import type { PointerEvent } from "react";
import { bestKnown, hourTones } from "../price";
import type { Day, Plan } from "../schema";
import { Axis } from "./Axis";
import { BOTTOM, LEFT, RIGHT, TOP, verticalScale, WIDTH } from "./svg";

const HEIGHT = 340;

type Props = {
  day: Day;
  factor: number;
  title: string;
  plan: Plan | null;
  selected: number | null;
  onSelect: (hour: number | null) => void;
};

/** A bar per hour. Before the auction each bar carries its 80% range; after it, the forecast. */
export function HourChart({ day, factor, title, plan, selected, onSelect }: Props) {
  const scale = (values: number[]) => values.map((v) => v * factor);
  const prices = scale(bestKnown(day));
  const low = scale(day.q10);
  const high = scale(day.q90);
  const forecast = scale(day.forecast);
  const tones = hourTones(prices);
  const settled = day.actual !== null;
  const shown = settled ? [...prices, ...forecast] : [...prices, ...low, ...high];
  const { values, y } = verticalScale(Math.min(...shown), Math.max(...shown), HEIGHT);
  const slot = (WIDTH - LEFT - RIGHT) / 24;
  const x = (hour: number) => LEFT + slot * hour;

  const onPointer = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const hour = Math.floor((((event.clientX - box.left) / box.width) * WIDTH - LEFT) / slot);
    onSelect(hour >= 0 && hour < 24 ? hour : null);
  };

  return (
    <chakra.svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={title}
      display="block"
      w="full"
      touchAction="pan-y"
      fontSize={{ base: "22px", md: "12px" }}
      onPointerMove={onPointer}
      onPointerDown={onPointer}
      onPointerLeave={() => onSelect(null)}
    >
      <Axis values={values} y={y} />
      {plan && (
        <chakra.rect
          x={x(plan.start)}
          width={slot * (plan.end - plan.start)}
          y={TOP}
          height={HEIGHT - TOP - BOTTOM}
          rx={6}
          fill="colorPalette.solid"
          opacity={0.13}
        />
      )}
      {prices.map((price, hour) => (
        <chakra.rect
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the hour
          key={hour}
          x={x(hour) + slot * 0.14}
          width={slot * 0.72}
          y={Math.min(y(price), y(0))}
          height={Math.max(Math.abs(y(price) - y(0)), 1)}
          rx={3}
          fill={`price.${tones[hour]}`}
          opacity={selected === null || selected === hour ? 1 : 0.45}
          transition="opacity 0.15s"
        />
      ))}
      {prices.map((_, hour) => {
        const middle = x(hour) + slot / 2;
        const cap = slot * 0.16;
        const [bottom, top] = [y(low[hour] ?? 0), y(high[hour] ?? 0)];
        return settled ? (
          <chakra.line
            // biome-ignore lint/suspicious/noArrayIndexKey: the index is the hour
            key={hour}
            x1={x(hour) + 2}
            x2={x(hour) + slot - 2}
            y1={y(forecast[hour] ?? 0)}
            y2={y(forecast[hour] ?? 0)}
            stroke="fg"
            strokeWidth={2.5}
          />
        ) : (
          <chakra.path
            // biome-ignore lint/suspicious/noArrayIndexKey: the index is the hour
            key={hour}
            d={`M${middle} ${bottom}V${top}M${middle - cap} ${bottom}h${2 * cap}M${middle - cap} ${top}h${2 * cap}`}
            stroke="fg"
            strokeWidth={1.5}
            opacity={0.65}
          />
        );
      })}
      {[0, 3, 6, 9, 12, 15, 18, 21].map((hour) => (
        <chakra.text
          key={hour}
          x={x(hour) + slot / 2}
          y={HEIGHT - 8}
          textAnchor="middle"
          fill="fg.muted"
        >
          {String(hour).padStart(2, "0")}
        </chakra.text>
      ))}
    </chakra.svg>
  );
}
