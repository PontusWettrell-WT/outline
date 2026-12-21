import type { TFunction } from "i18next";

/**
 * The "N open change request(s)" label. Outline does not use i18next plural
 * suffixes, so the singular and plural forms are separate keys.
 *
 * @param t the translation function.
 * @param count the number of open change requests.
 * @returns the translated label.
 */
export function openChangeRequestsLabel(t: TFunction, count: number): string {
  return count === 1
    ? t("{{ count }} open change request", { count })
    : t("{{ count }} open change requests", { count });
}
