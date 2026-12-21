import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import { VerificationStatus } from "../../../plugins/verification/shared/types";
import type { VerificationCoverage as Coverage } from "../../../plugins/verification/shared/types";
import { client } from "~/utils/ApiClient";
import { VerificationCoverage } from "./VerificationCoverage";

vi.mock("~/utils/ApiClient", () => ({ client: { post: vi.fn() } }));

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) =>
        key.replace(/{{\s*(\w+)\s*}}/g, (_m, name) =>
          String(options?.[name] ?? "")
        ),
    }),
  };
});

const postMock = vi.mocked(client.post);

function makeCoverage(overrides: Partial<Coverage> = {}): Coverage {
  return {
    verified: 2,
    total: 3,
    notVerified: [],
    notVerifiedCount: 0,
    ...overrides,
  };
}

async function renderCoverage(
  coverage: Coverage,
  props: React.ComponentProps<typeof VerificationCoverage> = {
    collectionId: "col-1",
  }
) {
  postMock.mockResolvedValue({ data: coverage });
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ThemeProvider theme={buildLightTheme({})}>
          <VerificationCoverage {...props} />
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

describe("VerificationCoverage", () => {
  beforeAll(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    postMock.mockReset();
  });

  it("rounds the percentage down", async () => {
    const { container, unmount } = await renderCoverage(
      makeCoverage({ verified: 2, total: 3 })
    );
    expect(container.textContent).toBe("2 of 3 pages verified · 66%");
    await unmount();
  });

  it("shows 100% only when all pages are verified", async () => {
    const all = await renderCoverage(makeCoverage({ verified: 3, total: 3 }));
    expect(all.container.textContent).toContain("100%");
    await all.unmount();

    const most = await renderCoverage(makeCoverage({ verified: 8, total: 9 }));
    expect(most.container.textContent).toContain("88%");
    expect(most.container.textContent).not.toContain("100%");
    await most.unmount();
  });

  it("rounds down without floating point error", async () => {
    const half = await renderCoverage(
      makeCoverage({ verified: 29, total: 50 })
    );
    expect(half.container.textContent).toContain("58%");
    await half.unmount();

    const hundred = await renderCoverage(
      makeCoverage({ verified: 29, total: 100 })
    );
    expect(hundred.container.textContent).toContain("29%");
    await hundred.unmount();
  });

  it("renders nothing when there are no pages", async () => {
    const { container, unmount } = await renderCoverage(
      makeCoverage({ verified: 0, total: 0 }),
      { collectionId: "col-1", leadingSeparator: true }
    );
    expect(container.innerHTML).toBe("");
    await unmount();
  });

  it("renders nothing while loading", async () => {
    postMock.mockReturnValue(new Promise(() => {}));
    const container = window.document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ThemeProvider theme={buildLightTheme({})}>
            <VerificationCoverage collectionId="col-1" leadingSeparator />
          </ThemeProvider>
        </MemoryRouter>
      );
    });
    expect(container.innerHTML).toBe("");
    await act(async () => root.unmount());
  });

  it("exposes the percentage on a progress bar", async () => {
    const { container, unmount } = await renderCoverage(
      makeCoverage({ verified: 2, total: 3 })
    );
    const bar = container.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute("aria-valuenow")).toBe("66");
    await unmount();
  });

  it("lists the pages that are not verified in a popover", async () => {
    const { container, unmount } = await renderCoverage(
      makeCoverage({
        verified: 1,
        total: 5,
        notVerified: [
          {
            id: "a",
            title: "Alpha",
            url: "/doc/alpha-1",
            status: VerificationStatus.Unverified,
          },
          {
            id: "b",
            title: "Beta",
            url: "/doc/beta-2",
            status: VerificationStatus.Outdated,
          },
        ],
        notVerifiedCount: 4,
      })
    );
    const trigger = container.querySelector("button") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    const body = window.document.body;
    expect(body.textContent).toContain("Not verified yet");
    const links = Array.from(body.querySelectorAll("a"));
    expect(links.map((a) => a.textContent)).toEqual(
      expect.arrayContaining(["Alpha", "Beta"])
    );
    expect(
      links.find((a) => a.textContent === "Alpha")?.getAttribute("href")
    ).toBe("/doc/alpha-1");
    expect(
      links.find((a) => a.textContent === "Beta")?.getAttribute("href")
    ).toBe("/doc/beta-2");
    expect(body.textContent).toContain("and 2 more");
    await unmount();
  });

  it("says all pages are verified instead of an empty list at 100%", async () => {
    const { container, unmount } = await renderCoverage(
      makeCoverage({
        verified: 3,
        total: 3,
        notVerified: [],
        notVerifiedCount: 0,
      })
    );
    const trigger = container.querySelector("button") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    const body = window.document.body;
    expect(body.textContent).toContain("All pages are verified");
    expect(body.textContent).not.toContain("Not verified yet");
    await unmount();
  });

  it("posts the document id for a document target", async () => {
    const { unmount } = await renderCoverage(makeCoverage(), {
      documentId: "doc-1",
    });
    expect(postMock).toHaveBeenCalledWith("/verifications.coverage", {
      documentId: "doc-1",
    });
    await unmount();
  });

  it("posts the collection id for a collection target", async () => {
    const { unmount } = await renderCoverage(makeCoverage(), {
      collectionId: "col-1",
    });
    expect(postMock).toHaveBeenCalledWith("/verifications.coverage", {
      collectionId: "col-1",
    });
    await unmount();
  });

  it("renders a leading separator before the line", async () => {
    const { container, unmount } = await renderCoverage(makeCoverage(), {
      collectionId: "col-1",
      leadingSeparator: true,
    });
    const first = container.firstElementChild;
    expect(first?.tagName).toBe("SPAN");
    expect(first?.textContent).toBe("");
    expect(container.textContent).toContain("2 of 3 pages verified");
    await unmount();
  });
});
