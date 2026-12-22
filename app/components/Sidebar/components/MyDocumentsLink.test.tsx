import { act } from "react";
import type * as ReactI18next from "react-i18next";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import {
  ChangeRequestAttentionKind,
  VerificationStatus,
} from "../../../../plugins/verification/shared/types";
import type {
  MyChangeRequestItem,
  MyDocumentItem,
} from "../../../../plugins/verification/shared/types";
import { useMyDocuments } from "~/components/Verification/useMyDocuments";
import { MyDocumentsLink } from "./MyDocumentsLink";

vi.mock("~/components/Verification/useMyDocuments", () => ({
  useMyDocuments: vi.fn(),
}));
vi.mock("~/routes/scenes", () => ({
  MyDocuments: { preload: vi.fn() },
}));
vi.mock("./SidebarLink", () => ({
  default: ({ label }: { label: React.ReactNode }) => <div>{label}</div>,
}));
vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  return { ...actual, useTranslation: () => ({ t: (key: string) => key }) };
});

const useMyDocumentsMock = vi.mocked(useMyDocuments);

function attentionItem(id: string) {
  return {
    documentId: id,
    status: VerificationStatus.Outdated,
  } as MyDocumentItem;
}

function changeRequest(
  id: string,
  kind: ChangeRequestAttentionKind
): MyChangeRequestItem {
  return { changeRequestId: id, kind } as MyChangeRequestItem;
}

async function renderLink(
  attention: MyDocumentItem[],
  changeRequests: MyChangeRequestItem[]
) {
  useMyDocumentsMock.mockReturnValue({
    data: { attention, documents: [], changeRequests, myChangeRequests: [] },
    error: false,
    refresh: vi.fn(),
  });
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ThemeProvider theme={buildLightTheme({})}>
          <MyDocumentsLink />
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

describe("MyDocumentsLink", () => {
  it("sidebar counts review rows but not needs-update rows", async () => {
    const { container, unmount } = await renderLink(
      [attentionItem("a"), attentionItem("b")],
      [
        changeRequest("r1", ChangeRequestAttentionKind.Review),
        changeRequest("r2", ChangeRequestAttentionKind.NeedsUpdate),
      ]
    );

    expect(container.textContent).toBe("My documents3");
    await unmount();
  });

  it("caps the count at 25+", async () => {
    const { container, unmount } = await renderLink(
      [],
      Array.from({ length: 30 }, (_, i) =>
        changeRequest(`r${i}`, ChangeRequestAttentionKind.Review)
      )
    );

    expect(container.textContent).toBe("My documents25+");
    await unmount();
  });
});
