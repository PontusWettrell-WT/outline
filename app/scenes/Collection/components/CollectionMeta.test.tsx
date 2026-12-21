import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import type Collection from "~/models/Collection";
import { CollectionMeta } from "./CollectionMeta";

vi.mock("~/components/Verification/VerificationCoverage", () => ({
  VerificationCoverage: (props: Record<string, unknown>) => (
    <span data-testid="coverage">{JSON.stringify(props)}</span>
  ),
}));
vi.mock("~/components/OwnersLabel", () => ({ default: () => null }));
vi.mock("~/components/Tooltip", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("~/hooks/useCurrentTeam", () => ({
  default: () => ({ sharing: false }),
}));
vi.mock("~/hooks/useStores", () => ({
  default: () => ({ shares: { getByCollectionId: () => undefined } }),
}));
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

describe("CollectionMeta", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it("renders verification coverage for the collection after the document count", async () => {
    const collection = {
      id: "collection-1",
      isPrivate: false,
      sharing: false,
      ownerIds: [],
      documents: [],
      asNavigationNode: { id: "collection-1", children: [] },
      fetchDocuments: vi.fn().mockResolvedValue(undefined),
    } as unknown as Collection;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ThemeProvider theme={buildLightTheme({})}>
          <CollectionMeta collection={collection} />
        </ThemeProvider>
      );
    });

    const coverage = container.querySelector('[data-testid="coverage"]');
    expect(coverage).not.toBeNull();
    expect(JSON.parse(coverage?.textContent ?? "{}")).toEqual({
      collectionId: "collection-1",
      leadingSeparator: true,
    });

    await act(async () => root.unmount());
    container.remove();
  });
});
