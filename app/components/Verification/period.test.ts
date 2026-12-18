import {
  INHERIT,
  buildPeriodOptions,
  periodFromValue,
  periodToValue,
} from "./period";

describe("period", () => {
  it("builds inherit first, then 1, 3, 6, 12 and 24 months", () => {
    const options = buildPeriodOptions("Inherit (6 months)", (m) => `${m}m`);

    expect(options).toEqual([
      { type: "item", label: "Inherit (6 months)", value: INHERIT },
      { type: "item", label: "1m", value: "1" },
      { type: "item", label: "3m", value: "3" },
      { type: "item", label: "6m", value: "6" },
      { type: "item", label: "12m", value: "12" },
      { type: "item", label: "24m", value: "24" },
    ]);
  });

  it("converts between values and months", () => {
    expect(periodFromValue(INHERIT)).toBeNull();
    expect(periodFromValue("12")).toEqual(12);
    expect(periodFromValue("abc")).toBeNull();
    expect(periodToValue(null)).toEqual(INHERIT);
    expect(periodToValue(3)).toEqual("3");
  });
});
