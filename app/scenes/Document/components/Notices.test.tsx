import { act } from "react";
import type * as ReactI18next from "react-i18next";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "styled-components";
import { ShareContext } from "@shared/hooks/useShare";
import { buildLightTheme } from "@shared/styles/theme";
import type Document from "~/models/Document";
import Notices from "./Notices";

vi.mock("~/components/Verification/OutdatedNotice", () => ({
  OutdatedNotice: () => <span>outdated-notice</span>,
}));

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

async function renderNotices(shareId?: string) {
  const container = window.document.createElement("div");
  const root = createRoot(container);
  const document = {
    id: "doc-1",
    updatedAt: "2026-01-01",
    archivedAt: null,
    deletedAt: null,
  } as unknown as Document;

  await act(async () => {
    root.render(
      <ThemeProvider theme={buildLightTheme({})}>
        <ShareContext.Provider value={{ shareId }}>
          <Notices document={document} readOnly />
        </ShareContext.Provider>
      </ThemeProvider>
    );
  });
  return { container, unmount: () => act(async () => root.unmount()) };
}

describe("Notices", () => {
  it("shows the outdated notice inside the app", async () => {
    const { container, unmount } = await renderNotices();
    expect(container.textContent).toContain("outdated-notice");
    await unmount();
  });

  it("does not mount the outdated notice on a public share", async () => {
    const { container, unmount } = await renderNotices("share-1");
    expect(container.textContent).not.toContain("outdated-notice");
    await unmount();
  });
});
