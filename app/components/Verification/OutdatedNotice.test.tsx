import type * as React from "react";
import { act } from "react";
import type * as ReactI18next from "react-i18next";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import {
  OutdatedReasonKind,
  VerificationStatus,
} from "../../../plugins/verification/shared/types";
import type { VerificationInfo } from "../../../plugins/verification/shared/types";
import type Document from "~/models/Document";
import { OutdatedNotice } from "./OutdatedNotice";
import { useVerification } from "./useVerification";

vi.mock("./useVerification", () => ({
  useVerification: vi.fn(),
}));

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, string>) =>
        key.replace(/{{\s*(\w+)\s*}}/g, (_m, name) => options?.[name] ?? ""),
    }),
  };
});

vi.mock("~/components/Button", () => ({
  default: ({
    children,
    onClick,
    disabled,
  }: {
    children: React.ReactNode;
    onClick: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

const useVerificationMock = vi.mocked(useVerification);

function makeInfo(overrides: Partial<VerificationInfo>): VerificationInfo {
  return {
    documentId: "doc-1",
    eligible: true,
    status: VerificationStatus.Outdated,
    owner: null,
    backupOwner: null,
    verifiedAt: null,
    verifiedBy: null,
    validUntil: null,
    outdatedAt: null,
    outdatedReason: null,
    periodMonths: 6,
    periodOverrideMonths: null,
    openChangeRequestCount: 0,
    abilities: {
      verify: true,
      flag: true,
      assign: false,
      claim: false,
      setPeriod: false,
      proposeChange: false,
    },
    ...overrides,
  };
}

async function renderNotice(info: VerificationInfo | undefined) {
  useVerificationMock.mockReturnValue({
    info,
    refresh: vi.fn(),
    perform: vi.fn(),
  });
  const container = window.document.createElement("div");
  const root = createRoot(container);
  const doc = { id: "doc-1", updatedAt: "2026-01-01" } as Document;
  await act(async () => {
    root.render(
      <ThemeProvider theme={buildLightTheme({})}>
        <OutdatedNotice document={doc} />
      </ThemeProvider>
    );
  });
  return { container, unmount: () => act(async () => root.unmount()) };
}

describe("OutdatedNotice", () => {
  it("renders nothing for a verified document", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({ status: VerificationStatus.Verified })
    );
    expect(container.textContent).toBe("");
    await unmount();
  });

  it("renders nothing when not eligible", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({ eligible: false })
    );
    expect(container.textContent).toBe("");
    await unmount();
  });

  it("shows the flagger and reason", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({
        outdatedReason: {
          kind: OutdatedReasonKind.Flag,
          text: "Pricing changed",
          by: { id: "u1", name: "Ada" },
        },
      })
    );
    expect(container.textContent).toContain(
      "This document may be wrong. Ada flagged it: “Pricing changed”"
    );
    expect(container.querySelector("button")?.textContent).toBe("Verify");
    await unmount();
  });

  it("shows the expired copy", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({
        outdatedReason: {
          kind: OutdatedReasonKind.Expired,
          text: null,
          by: null,
        },
      })
    );
    expect(container.textContent).toContain(
      "This document may be wrong. Its verification period ran out."
    );
    await unmount();
  });

  it("shows the drift copy", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({
        outdatedReason: {
          kind: OutdatedReasonKind.Drift,
          text: null,
          by: null,
        },
      })
    );
    expect(container.textContent).toContain(
      "This document may be wrong. Its linked sources have changed."
    );
    await unmount();
  });

  it("shows the drift text with a link to Slack", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({
        outdatedReason: {
          kind: OutdatedReasonKind.Drift,
          text: "#ops: Price is now 10 https://acme.slack.com/archives/C1/p1",
          by: null,
        },
      })
    );
    expect(container.textContent).toContain(
      "This document may be wrong. Its linked sources have changed."
    );
    expect(container.textContent).toContain("#ops: Price is now 10");
    const link = container.querySelector("a");
    expect(link?.textContent).toBe("View in Slack");
    expect(link?.getAttribute("href")).toBe(
      "https://acme.slack.com/archives/C1/p1"
    );
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    await unmount();
  });

  it("does not link a URL that is not Slack", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({
        outdatedReason: {
          kind: OutdatedReasonKind.Drift,
          text: "#ops: See https://evil.example.com/x",
          by: null,
        },
      })
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("https://evil.example.com/x");
    await unmount();
  });

  it("hides the Verify button without the ability", async () => {
    const { container, unmount } = await renderNotice(
      makeInfo({
        abilities: {
          verify: false,
          flag: false,
          assign: false,
          claim: false,
          setPeriod: false,
          proposeChange: false,
        },
      })
    );
    expect(container.querySelector("button")).toBeNull();
    await unmount();
  });
});
