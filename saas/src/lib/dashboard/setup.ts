import { z } from "zod";

const text = (limit: number) => z.string().trim().min(2).max(limit).regex(/^[^\p{Cc}]+$/u);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const zones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
const fields = z.union([
  z.strictObject({ city: text(100) }),
  z.strictObject({ sector: text(100), services: text(500) }),
  z.strictObject({
    minimum_budget: z.number().int().min(0).max(1_000_000_000),
    urgent_days: z.number().int().min(1).max(365),
    custom_rules: z.boolean().optional(),
    review_all: z.boolean().optional(),
  }),
  z.strictObject({
    timezone: z.string().refine(zone => zones.has(zone)),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7)
      .refine(days => new Set(days).size === days.length),
    opens: time, closes: time,
  }).refine(v => v.opens < v.closes),
]);
export const setupChange = z.strictObject({
  revision: z.number().int().min(0).max(2147483646), fields,
});
export type Setup = {
  revision: number;
  custom_rules: boolean;
  review_all: boolean;
  city: string;
  sector: string | null;
  services: string | null;
  minimum_budget: number | null;
  urgent_days: number | null;
  timezone: string | null;
  weekdays: number[] | null;
  opens: string | null;
  closes: string | null;
};
