import * as React from "react";
import { useTranslation } from "react-i18next";
import { InputSelect } from "~/components/InputSelect";
import { buildPeriodOptions, periodFromValue, periodToValue } from "./period";

interface Props {
  /** The label of the field. */
  label?: string;
  /** The override in months, null to inherit. */
  value: number | null;
  /** The period in effect when inheriting. */
  inheritedMonths: number;
  /** Called with the picked months, null to inherit. */
  onChange: (months: number | null) => void;
  /** Whether the select is disabled. */
  disabled?: boolean;
}

/**
 * A select for a Verification Period, with an option to inherit.
 *
 * @param props the component props.
 * @returns the select.
 */
export const PeriodSelect = React.memo(function PeriodSelect({
  label,
  value,
  inheritedMonths,
  onChange,
  disabled,
}: Props) {
  const { t } = useTranslation();

  const options = React.useMemo(
    () =>
      buildPeriodOptions(
        inheritedMonths === 1
          ? t("Inherit (1 month)")
          : t("Inherit ({{ count }} months)", { count: inheritedMonths }),
        (months) =>
          months === 1
            ? t("1 month")
            : t("{{ count }} months", { count: months })
      ),
    [t, inheritedMonths]
  );

  const handleChange = React.useCallback(
    (next: string) => onChange(periodFromValue(next)),
    [onChange]
  );

  return (
    <InputSelect
      label={label ?? t("Verification period")}
      options={options}
      value={periodToValue(value)}
      onChange={handleChange}
      disabled={disabled}
    />
  );
});
