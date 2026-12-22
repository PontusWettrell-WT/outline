import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import {
  AttentionKind,
  ChangeRequestAttentionKind,
  OutdatedReasonKind,
  VerificationStatus,
} from "../../../plugins/verification/shared/types";
import type {
  MyChangeRequestItem,
  MyDocumentItem,
  MyDocumentsResponse,
} from "../../../plugins/verification/shared/types";
import { useMyDocuments } from "~/components/Verification/useMyDocuments";
import useCurrentUser from "~/hooks/useCurrentUser";
import { client } from "~/utils/ApiClient";
import MyDocuments from ".";

vi.mock("~/components/Verification/useMyDocuments", () => ({
  useMyDocuments: vi.fn(),
}));
vi.mock("~/hooks/useCurrentUser", () => ({ default: vi.fn() }));
vi.mock("~/utils/ApiClient", () => ({ client: { post: vi.fn() } }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("~/components/Button", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: ({
    children,
    onClick,
    disabled,
    to,
    "aria-label": ariaLabel,
  }: {
    children: React.ReactNode;
    onClick: () => void;
    disabled?: boolean;
    to?: string;
    "aria-label"?: string;
  }) =>
    to ? (
      <a href={to} aria-label={ariaLabel}>
        {children}
      </a>
    ) : (
      <button type="button" onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
}));
vi.mock("~/components/Scene", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("~/components/Time", () => ({
  default: ({ dateTime }: { dateTime: string }) => <span>{dateTime}</span>,
}));
vi.mock("~/scenes/MyDocuments/components/UnownedDocuments", () => ({
  UnownedDocuments: () => null,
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

const useMyDocumentsMock = vi.mocked(useMyDocuments);
const useCurrentUserMock = vi.mocked(useCurrentUser);
const postMock = vi.mocked(client.post);
const refresh = vi.fn();

function makeItem(overrides: Partial<MyDocumentItem>): MyDocumentItem {
  return {
    documentId: "doc",
    title: "Doc",
    url: "/doc/doc",
    collectionName: "Handbook",
    status: VerificationStatus.Verified,
    ownership: { kind: "user" },
    verifiedAt: null,
    validUntil: null,
    outdatedAt: null,
    outdatedReason: null,
    attention: null,
    ...overrides,
  };
}

const outdated = makeItem({
  documentId: "d1",
  title: "Pricing",
  status: VerificationStatus.Outdated,
  attention: AttentionKind.Outdated,
  outdatedReason: {
    kind: OutdatedReasonKind.Flag,
    text: "Numbers changed",
    by: { id: "u2", name: "Ada" },
  },
});
const expiring = makeItem({
  documentId: "d2",
  title: "Onboarding",
  attention: AttentionKind.Expiring,
  validUntil: "2027-01-02T00:00:00.000Z",
  ownership: { kind: "group", name: "Support" },
});
const unverified = makeItem({
  documentId: "d3",
  title: "Runbook",
  status: VerificationStatus.Unverified,
  attention: AttentionKind.Unverified,
  ownership: { kind: "backup", name: "Ops" },
});

function setup(
  data:
    | (Omit<MyDocumentsResponse, "changeRequests" | "myChangeRequests"> &
        Partial<
          Pick<MyDocumentsResponse, "changeRequests" | "myChangeRequests">
        >)
    | undefined,
  opts: { admin?: boolean; error?: boolean } = {}
) {
  useMyDocumentsMock.mockReturnValue({
    data: data && { changeRequests: [], myChangeRequests: [], ...data },
    error: opts.error ?? false,
    refresh,
  });
  useCurrentUserMock.mockReturnValue({
    isAdmin: opts.admin ?? false,
  } as ReturnType<typeof useCurrentUser>);
}

async function renderPage() {
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ThemeProvider theme={buildLightTheme({})}>
          <MyDocuments />
        </ThemeProvider>
      </MemoryRouter>
    );
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function buttons(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll("button")).filter(
    (b) => b.textContent === label
  );
}

describe("MyDocuments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    refresh.mockResolvedValue(undefined);
    postMock.mockResolvedValue({});
  });

  it("shows attention rows in order with their reasons", async () => {
    setup({
      attention: [outdated, expiring, unverified],
      documents: [outdated, expiring, unverified],
    });
    const { container, unmount } = await renderPage();
    const rows = Array.from(container.querySelectorAll("li"));

    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain("Pricing");
    expect(rows[0].textContent).toContain("Numbers changed · Flagged by Ada");
    expect(rows[1].textContent).toContain("Onboarding");
    expect(rows[1].textContent).toContain("Expires 2027-01-02");
    expect(rows[2].textContent).toContain("Runbook");
    expect(container.textContent).toContain("Backup: Ops");
    expect(container.textContent).toContain("Support");
    await unmount();
  });

  it("shows the drift text instead of the generic line", async () => {
    const drift = makeItem({
      documentId: "d4",
      title: "Pricing",
      status: VerificationStatus.Outdated,
      attention: AttentionKind.Outdated,
      outdatedReason: {
        kind: OutdatedReasonKind.Drift,
        text: "#ops: Price is now 10 https://acme.slack.com/archives/C1/p1",
        by: null,
      },
    });
    const guestDrift = makeItem({
      documentId: "d5",
      title: "Runbook",
      status: VerificationStatus.Outdated,
      attention: AttentionKind.Outdated,
      outdatedReason: { kind: OutdatedReasonKind.Drift, text: null, by: null },
    });
    setup({
      attention: [drift, guestDrift],
      documents: [drift, guestDrift],
    });
    const { container, unmount } = await renderPage();
    const rows = Array.from(container.querySelectorAll("li"));

    expect(rows[0].textContent).toContain("#ops: Price is now 10");
    expect(rows[0].textContent).not.toContain("Linked sources have changed");
    expect(
      Array.from(rows[0].querySelectorAll("a")).map((a) => a.textContent)
    ).toContain("View in Slack");
    expect(rows[1].textContent).toContain("Linked sources have changed");
    await unmount();
  });

  it("shows review and needs-update rows before document rows", async () => {
    const changeRequests: MyChangeRequestItem[] = [
      {
        changeRequestId: "cr1",
        documentId: "d9",
        documentTitle: "Handbook page",
        collectionName: "Handbook",
        summary: "Fix typo",
        authorName: "Ada",
        kind: ChangeRequestAttentionKind.Review,
        at: "2027-01-01T00:00:00.000Z",
      },
      {
        changeRequestId: "cr2",
        documentId: "d8",
        documentTitle: "Policy",
        collectionName: "Handbook",
        summary: "New wording",
        authorName: "Me",
        kind: ChangeRequestAttentionKind.NeedsUpdate,
        at: "2027-01-01T00:00:00.000Z",
      },
    ];
    setup({ attention: [outdated], documents: [outdated], changeRequests });
    const { container, unmount } = await renderPage();
    const rows = Array.from(container.querySelectorAll("li"));

    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain("Handbook page");
    expect(rows[0].textContent).toContain("Review change request");
    expect(rows[0].textContent).toContain("· Fix typo");
    expect(rows[0].querySelector("a")?.getAttribute("href")).toBe(
      "/change-requests/cr1"
    );
    const review = rows[0].querySelector(
      'a[aria-label="Review the change request to Handbook page"]'
    );
    expect(review?.textContent).toBe("Review");
    expect(review?.getAttribute("href")).toBe("/change-requests/cr1");
    expect(rows[1].textContent).toContain("Change request needs an update");
    expect(rows[1].textContent).toContain("· New wording");
    const update = rows[1].querySelector(
      'a[aria-label="Update the change request to Policy"]'
    );
    expect(update?.textContent).toBe("Update");
    expect(update?.getAttribute("href")).toBe("/change-requests/cr2");
    expect(rows[2].textContent).toContain("Pricing");
    expect(container.textContent).not.toContain(
      "Nothing needs your attention."
    );
    await unmount();
  });

  it("lists the user's own change requests with a View button", async () => {
    const myChangeRequests: MyChangeRequestItem[] = [
      {
        changeRequestId: "cr3",
        documentId: "d7",
        documentTitle: "Runbook",
        collectionName: "Ops",
        summary: "Add rollback step",
        authorName: "Me",
        kind: ChangeRequestAttentionKind.Waiting,
        at: "2027-01-01T00:00:00.000Z",
      },
    ];
    setup({ attention: [], documents: [], myChangeRequests });
    const { container, unmount } = await renderPage();

    expect(container.textContent).toContain("Your change requests");
    expect(container.textContent).toContain("Nothing needs your attention.");
    const rows = Array.from(container.querySelectorAll("li"));
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("Runbook");
    expect(rows[0].textContent).toContain("Waiting for review");
    expect(rows[0].textContent).toContain("· Add rollback step");
    const view = rows[0].querySelector(
      'a[aria-label="View your change request to Runbook"]'
    );
    expect(view?.textContent).toBe("View");
    expect(view?.getAttribute("href")).toBe("/change-requests/cr3");
    await unmount();
  });

  it("hides the own change requests section when there are none", async () => {
    setup({ attention: [], documents: [] });
    const { container, unmount } = await renderPage();

    expect(container.textContent).not.toContain("Your change requests");
    await unmount();
  });

  it("refreshes once on mount", async () => {
    setup({ attention: [], documents: [] });
    const { unmount } = await renderPage();

    expect(refresh).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("shows the empty state when nothing needs attention", async () => {
    setup({ attention: [], documents: [makeItem({})] });
    const { container, unmount } = await renderPage();

    expect(container.textContent).toContain("Nothing needs your attention.");
    expect(container.querySelectorAll("li")).toHaveLength(0);
    await unmount();
  });

  it("filters the table by status", async () => {
    setup({
      attention: [],
      documents: [outdated, unverified],
    });
    const { container, unmount } = await renderPage();
    const select = container.querySelector<HTMLSelectElement>("select");
    if (!select) {
      throw new Error("select not found");
    }

    expect(container.querySelectorAll("tbody tr")).toHaveLength(2);

    await act(async () => {
      select.value = VerificationStatus.Outdated;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("Pricing");

    await act(async () => {
      select.value = VerificationStatus.Verified;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(container.querySelectorAll("tbody tr")).toHaveLength(0);
    expect(container.textContent).toContain("No documents match this filter.");
    await unmount();
  });

  it("verifies and refreshes", async () => {
    setup({ attention: [outdated], documents: [outdated] });
    const { container, unmount } = await renderPage();
    refresh.mockClear();

    await act(async () => {
      buttons(container, "Verify")[0].click();
    });

    expect(postMock).toHaveBeenCalledWith("/verifications.verify", {
      documentId: "d1",
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(toastError).not.toHaveBeenCalled();
    await unmount();
  });

  it("shows an error and refreshes when verify fails", async () => {
    setup({ attention: [outdated], documents: [outdated] });
    postMock.mockRejectedValueOnce(new Error("Authorization error"));
    const { container, unmount } = await renderPage();
    refresh.mockClear();

    await act(async () => {
      buttons(container, "Verify")[0].click();
    });

    expect(toastError).toHaveBeenCalledWith("Authorization error");
    expect(refresh).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("shows an error with a retry button when loading failed", async () => {
    setup(undefined, { error: true });
    const { container, unmount } = await renderPage();
    refresh.mockClear();

    expect(container.textContent).toContain("Could not load your documents.");

    await act(async () => {
      buttons(container, "Try again")[0].click();
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("hides the Unowned tab for non-admins and shows it for admins", async () => {
    setup({ attention: [], documents: [] }, { admin: false });
    const first = await renderPage();
    expect(buttons(first.container, "Unowned documents")).toHaveLength(0);
    await first.unmount();

    setup({ attention: [], documents: [] }, { admin: true });
    const second = await renderPage();
    expect(buttons(second.container, "Unowned documents")).toHaveLength(1);
    await second.unmount();
  });
});
