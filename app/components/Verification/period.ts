import type { Option } from "~/components/InputSelect";

/** The value of the option that removes an override. */
export const INHERIT = "inherit";

/** The period lengths, in months, that can be picked. */
export const PeriodChoices = [1, 3, 6, 12, 24];

/**
 * Builds the options of a period select.
 *
 * @param inheritLabel the label of the option that removes the override.
 * @param monthsLabel returns the label of an option of the given length.
 * @returns the select options, inherit first.
 */
export function buildPeriodOptions(
  inheritLabel: string,
  monthsLabel: (months: number) => string
): Option[] {
  return [
    { type: "item", label: inheritLabel, value: INHERIT },
    ...PeriodChoices.map((months): Option => ({
      type: "item",
      label: monthsLabel(months),
      value: String(months),
    })),
  ];
}

/**
 * Converts a select value to a period.
 *
 * @param value the select value.
 * @returns the months, or null for inherit.
 */
export function periodFromValue(value: string): number | null {
  const months = Number(value);
  return value === INHERIT || !Number.isInteger(months) ? null : months;
}

/**
 * Converts a period to a select value.
 *
 * @param months the months, or null for inherit.
 * @returns the select value.
 */
export function periodToValue(months: number | null): string {
  return months === null ? INHERIT : String(months);
}

/**
 * Picks the period a document inherits, the one it would have without its own
 * override.
 *
 * @param effectiveMonths the period in effect for the document.
 * @param overrideMonths the document's own override, or null.
 * @param fetchedInherited the inherited period fetched from the server, if loaded.
 * @returns the inherited period, or undefined while it is still unknown.
 */
export function inheritedPeriod(
  effectiveMonths: number,
  overrideMonths: number | null,
  fetchedInherited: number | undefined
): number | undefined {
  return overrideMonths === null ? effectiveMonths : fetchedInherited;
}
