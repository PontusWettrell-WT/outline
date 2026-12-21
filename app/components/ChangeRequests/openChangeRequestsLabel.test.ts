import type { TFunction } from "i18next";
import { openChangeRequestsLabel } from "./openChangeRequestsLabel";

// Interpolates the key without any pluralisation, as Outline's i18n does.
const t = ((key: string, options?: Record<string, unknown>) =>
  key.replace(/{{\s*(\w+)\s*}}/g, (_m, name) =>
    String(options?.[name] ?? ""),
  )) as unknown as TFunction;

describe("openChangeRequestsLabel", () => {
  it("uses the singular for one", () => {
    expect(openChangeRequestsLabel(t, 1)).toBe("1 open change request");
  });

  it("uses the plural otherwise", () => {
    expect(openChangeRequestsLabel(t, 3)).toBe("3 open change requests");
    expect(openChangeRequestsLabel(t, 0)).toBe("0 open change requests");
  });
});
