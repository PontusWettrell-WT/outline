import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import { client } from "~/utils/ApiClient";
import { LinkedSourcesPanel } from "./LinkedSourcesPanel";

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

const general = { channelId: "C1", name: "general", source: "collection" };
const launch = { channelId: "C2", name: "launch", source: "document" };

type Routes = {
  list?: unknown[];
  channels?: unknown[];
  channelsFail?: boolean;
};

function mockRoutes({ list = [], channels = [], channelsFail }: Routes) {
  postMock.mockImplementation((async (path: string) => {
    if (path === "/linkedSources.list") {
      return { data: list };
    }
    if (path === "/slackChannels.list") {
      if (channelsFail) {
        throw new Error("boom");
      }
      return { data: channels };
    }
    return { data: list };
  }) as unknown as typeof client.post);
}

async function renderPanel(
  props: React.ComponentProps<typeof LinkedSourcesPanel>
) {
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <ThemeProvider theme={buildLightTheme({})}>
        <LinkedSourcesPanel {...props} />
      </ThemeProvider>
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

describe("LinkedSourcesPanel", () => {
  beforeAll(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  beforeEach(() => {
    postMock.mockReset();
  });

  it("renders the chips with their source labels", async () => {
    mockRoutes({ list: [general, launch] });
    const { container, unmount } = await renderPanel({
      documentId: "doc-1",
      canEdit: false,
    });
    expect(postMock).toHaveBeenCalledWith("/linkedSources.list", {
      documentId: "doc-1",
    });
    const text = container.textContent;
    expect(text).toContain("#general");
    expect(text).toContain("from collection");
    expect(text).toContain("#launch");
    expect(text).toContain("on this page");
    await unmount();
  });

  it("is read-only without canEdit", async () => {
    mockRoutes({ list: [general] });
    const { container, unmount } = await renderPanel({
      documentId: "doc-1",
      canEdit: false,
    });
    expect(container.querySelector("input")).toBeNull();
    expect(container.querySelector("button")).toBeNull();
    expect(postMock).not.toHaveBeenCalledWith(
      "/slackChannels.list",
      expect.anything()
    );
    await unmount();
  });

  it("links a channel picked from the search results", async () => {
    mockRoutes({
      list: [],
      channels: [{ channelId: "C3", name: "random" }],
    });
    const { container, unmount } = await renderPanel({
      collectionId: "col-1",
      canEdit: true,
    });
    expect(container.querySelector("input")).not.toBeNull();
    const pick = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("#random")
    ) as HTMLButtonElement;

    mockRoutes({
      list: [{ channelId: "C3", name: "random", source: "collection" }],
      channels: [{ channelId: "C3", name: "random" }],
    });
    await act(async () => {
      pick.click();
    });

    expect(postMock).toHaveBeenCalledWith("/linkedSources.create", {
      collectionId: "col-1",
      channelId: "C3",
    });
    expect(container.textContent).toContain("#random");
    await unmount();
  });

  it("removes an inherited chip with a page-specific label", async () => {
    mockRoutes({ list: [general], channels: [] });
    const { container, unmount } = await renderPanel({
      documentId: "doc-1",
      canEdit: true,
    });
    const remove = container.querySelector(
      '[aria-label="Don\'t check this page against #general"]'
    ) as HTMLButtonElement;
    expect(remove).not.toBeNull();

    mockRoutes({ list: [] });
    await act(async () => {
      remove.click();
    });

    expect(postMock).toHaveBeenCalledWith("/linkedSources.delete", {
      documentId: "doc-1",
      channelId: "C1",
    });
    expect(container.textContent).not.toContain("#general");
    await unmount();
  });

  it("labels the remove button plainly for a direct link", async () => {
    mockRoutes({ list: [launch] });
    const { container, unmount } = await renderPanel({
      documentId: "doc-1",
      canEdit: true,
    });
    expect(
      container.querySelector('[aria-label="Remove #launch"]')
    ).not.toBeNull();
    await unmount();
  });

  it("says Slack is not connected when nothing is linked or synced", async () => {
    mockRoutes({ list: [], channels: [] });
    const { container, unmount } = await renderPanel({
      collectionId: "col-1",
      canEdit: true,
    });
    expect(container.textContent).toContain(
      "Slack isn't connected yet. Ask an admin to set it up."
    );
    await unmount();
  });

  it("does not say Slack is missing when channels exist", async () => {
    mockRoutes({ list: [], channels: [{ channelId: "C3", name: "random" }] });
    const { container, unmount } = await renderPanel({
      collectionId: "col-1",
      canEdit: true,
    });
    expect(container.textContent).not.toContain("isn't connected");
    expect(container.textContent).toContain("No linked sources yet");
    await unmount();
  });

  it("never looks up channels for a read-only viewer of an empty page", async () => {
    mockRoutes({ list: [], channels: [] });
    const { container, unmount } = await renderPanel({
      documentId: "doc-1",
      canEdit: false,
    });
    expect(postMock).not.toHaveBeenCalledWith(
      "/slackChannels.list",
      expect.anything()
    );
    expect(container.textContent).toContain("No linked sources yet");
    expect(container.textContent).not.toContain("isn't connected");
    await unmount();
  });

  it("shows an error instead of not-connected when the lookup fails", async () => {
    mockRoutes({ list: [], channelsFail: true });
    const { container, unmount } = await renderPanel({
      collectionId: "col-1",
      canEdit: true,
    });
    expect(container.textContent).toContain("Couldn't load Slack channels.");
    expect(container.textContent).not.toContain("isn't connected");
    await unmount();
  });
});
