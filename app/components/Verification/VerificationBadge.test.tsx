import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import { VerificationStatus } from "../../../plugins/verification/shared/types";
import type { VerificationInfo } from "../../../plugins/verification/shared/types";
import type Document from "~/models/Document";
import { useVerification } from "./useVerification";
import { VerificationBadge } from "./VerificationBadge";

vi.mock("./useVerification", () => ({
  useVerification: vi.fn(),
}));

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  const plurals: Record<string, string> = {
    "{{ count }} open change request": "{{ count }} open change requests",
  };
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        const template =
          options?.count !== undefined && options.count !== 1
            ? (plurals[key] ?? key)
            : key;
        return template.replace(/{{\s*(\w+)\s*}}/g, (_m, name) =>
          String(options?.[name] ?? "")
        );
      },
    }),
  };
});

vi.mock("~/components/Time", () => ({
  default: () => null,
}));

const useVerificationMock = vi.mocked(useVerification);

function makeInfo(openChangeRequestCount: number): VerificationInfo {
  return {
    documentId: "doc-1",
    eligible: true,
    status: VerificationStatus.Verified,
    owner: { type: "user", id: "u1", name: "Ada" },
    backupOwner: null,
    verifiedAt: null,
    verifiedBy: null,
    validUntil: null,
    outdatedAt: null,
    outdatedReason: null,
    periodMonths: 6,
    periodOverrideMonths: null,
    openChangeRequestCount,
    abilities: {
      verify: false,
      flag: false,
      assign: false,
      claim: false,
      setPeriod: false,
      proposeChange: true,
    },
  } as VerificationInfo;
}

async function renderBadge(count: number) {
  useVerificationMock.mockReturnValue({
    info: makeInfo(count),
    refresh: vi.fn(),
    perform: vi.fn(),
  });
  const container = window.document.createElement("div");
  const root = createRoot(container);
  const doc = {
    id: "doc-1",
    updatedAt: "2026-01-01",
    path: "/doc/hello-abc",
  } as unknown as Document;
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ThemeProvider theme={buildLightTheme({})}>
          <VerificationBadge document={doc} />
        </ThemeProvider>
      </MemoryRouter>
    );
  });
  return { container, unmount: () => act(async () => root.unmount()) };
}

describe("VerificationBadge", () => {
  beforeAll(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it("links the open change request count", async () => {
    const one = await renderBadge(1);
    const link = one.container.querySelector("a");
    expect(link?.textContent).toBe("1 open change request");
    expect(link?.getAttribute("href")).toBe("/doc/hello-abc/change-requests");
    await one.unmount();

    const three = await renderBadge(3);
    expect(three.container.querySelector("a")?.textContent).toBe(
      "3 open change requests"
    );
    await three.unmount();
  });

  it("shows no link at 0", async () => {
    const { container, unmount } = await renderBadge(0);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).not.toContain("change request");
    await unmount();
  });
});
