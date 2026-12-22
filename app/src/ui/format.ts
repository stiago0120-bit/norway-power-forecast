const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

export const number = (value: number) => whole.format(value).replace(/^-0$/, "0");
export const percent = (value: number) => `${Math.round(value * 100)}%`;
export const clock = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** Date in Oslo, `offset` days from today, as YYYY-MM-DD. */
export function osloDate(offset = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo" }).format(new Date());
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** `short` is relative where possible: "Today", "Tomorrow", or the weekday. */
export function dayName(iso: string): { short: string; date: string } {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
  const relative = ["Yesterday", "Today", "Tomorrow"][[-1, 0, 1].map(osloDate).indexOf(iso)];
  return {
    short: relative ?? format({ weekday: "long" }),
    date: format({ weekday: "long", day: "numeric", month: "long" }),
  };
}

/** "LEAR 120d" is the internal name of a sparse regression on 120 days. */
export const modelName = (name: string) => name.replace(/^LEAR (\d+)d$/, "Regression, $1 days");
