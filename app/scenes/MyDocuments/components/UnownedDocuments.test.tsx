import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import type {
  UnownedDocumentItem,
  VerificationInfo,
} from "../../../../plugins/verification/shared/types";
import { client } from "~/utils/ApiClient";
import { UnownedDocuments } from "./UnownedDocuments";

const toastError = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("~/utils/ApiClient", () => ({ client: { post: vi.fn() } }));
vi.mock("~/components/Time", () => ({
  default: ({ dateTime }: { dateTime: string }) => <span>{dateTime}</span>,
}));
vi.mock("~/components/Button", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: ({
    children,
    onClick,
    disabled,
    "aria-label": ariaLabel,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    "aria-label"?: string;
  }) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
    >
      {children}
    </button>
  ),
}));
vi.mock("~/components/primitives/Popover", () => ({
  Popover: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  PopoverContent: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("~/components/Verification/useVerification", () => ({
  useVerification: () => {
    const [owner, setOwner] = React.useState<VerificationInfo["owner"]>(null);
    const info = { documentId: "x", owner } as VerificationInfo;
    const perform = async () => setOwner({ type: "user", id: "u", name: "U" });
    return { info, perform, refresh: vi.fn() };
  },
}));
vi.mock("~/components/Verification/VerificationPopover", () => ({
  AssignSection: ({
    run,
  }: {
    run: (route: string, body: Record<string, unknown>) => Promise<void>;
  }) => (
    <button type="button" onClick={() => void run("assign", {})}>
      Pick owner
    </button>
  ),
}));
const t = vi.hoisted(
  () => (key: string, options?: Record<string, string>) =>
    key.replace(/{{\s*(\w+)\s*}}/g, (_m, name) => options?.[name] ?? ""),
);

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  return {
    ...actual,
    useTranslation: () => ({ t }),
  };
});

const postMock = vi.mocked(client.post);

function makeItems(count: number, start = 0): UnownedDocumentItem[] {
  return Array.from({ length: count }, (_, i) => ({
    documentId: `d${start + i}`,
    title: `Doc ${start + i}`,
    url: `/doc/d${start + i}`,
    collectionName: "Handbook",
    unownedAt: null,
    openChangeRequestCount: 0,
  }));
}

async function renderList(onAssigned = vi.fn()) {
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ThemeProvider theme={buildLightTheme({})}>
          <UnownedDocuments onAssigned={onAssigned} />
        </ThemeProvider>
      </MemoryRouter>,
    );
  });
  return {
    container,
    onAssigned,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function button(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  );
}

describe("UnownedDocuments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads the first page and renders rows", async () => {
    postMock.mockResolvedValueOnce({ data: makeItems(2) });
    const { container, unmount } = await renderList();

    expect(postMock).toHaveBeenCalledWith("/verifications.unowned", {
      offset: 0,
      limit: 100,
    });
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.textContent).toContain("Doc 1");
    expect(button(container, "Load more")).toBeUndefined();
    await unmount();
  });

  it("unowned rows show their open change request count", async () => {
    postMock.mockResolvedValueOnce({
      data: [
        { ...makeItems(1)[0], openChangeRequestCount: 2 },
        { ...makeItems(1, 1)[0], openChangeRequestCount: 1 },
        { ...makeItems(1, 2)[0], openChangeRequestCount: 0 },
      ],
    });
    const { container, unmount } = await renderList();
    const rows = container.querySelectorAll("li");

    expect(rows[0].textContent).toContain("2 open change requests");
    expect(rows[1].textContent).toContain("1 open change request");
    expect(rows[1].textContent).not.toContain("1 open change requests");
    expect(rows[2].textContent).not.toContain("open change request");
    await unmount();
  });

  it("loads more only after a full page and appends rows", async () => {
    postMock
      .mockResolvedValueOnce({ data: makeItems(100) })
      .mockResolvedValueOnce({ data: makeItems(3, 100) });
    const { container, unmount } = await renderList();

    expect(container.querySelectorAll("li")).toHaveLength(100);

    await act(async () => {
      button(container, "Load more")?.click();
    });

    expect(postMock).toHaveBeenLastCalledWith("/verifications.unowned", {
      offset: 100,
      limit: 100,
    });
    expect(container.querySelectorAll("li")).toHaveLength(103);
    expect(button(container, "Load more")).toBeUndefined();
    await unmount();
  });

  it("removes a row and notifies after a successful assign", async () => {
    postMock.mockResolvedValueOnce({ data: makeItems(2) });
    const { container, onAssigned, unmount } = await renderList();

    await act(async () => {
      button(container, "Pick owner")?.click();
    });

    expect(onAssigned).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.textContent).not.toContain("Doc 0");
    await unmount();
  });

  it("shows an error with a retry when the first load fails", async () => {
    postMock.mockRejectedValueOnce(new Error("boom"));
    const { container, unmount } = await renderList();

    expect(toastError).toHaveBeenCalledWith("boom");
    expect(container.textContent).toContain(
      "Could not load unowned documents.",
    );

    postMock.mockResolvedValueOnce({ data: makeItems(1) });
    await act(async () => {
      button(container, "Try again")?.click();
    });

    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.textContent).not.toContain("Could not load");
    await unmount();
  });
});
