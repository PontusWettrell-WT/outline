import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import type { ChangeRequestItem } from "../../../plugins/verification/shared/changeRequests";
import DraftEditor from "./components/DraftEditor";

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});
vi.mock("~/components/Editor", () => ({
  default: (props: Record<string, unknown>) => (
    <div
      data-testid="editor"
      data-has-id={String(props.id !== undefined)}
      data-has-upload={String(props.uploadFile !== undefined)}
    />
  ),
}));
vi.mock("~/components/ChangeRequests/ProposalDiff", () => ({
  default: () => <div data-testid="diff" />,
}));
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

const doc = { type: "doc", content: [] };
const makeRequest = (over: Partial<ChangeRequestItem> = {}) =>
  ({
    id: "cr-1",
    documentId: "doc-1",
    documentUrl: "/doc/hello-abc",
    status: "draft",
    summary: null,
    title: "Hello",
    content: doc,
    baseTitle: "Hello",
    baseContent: doc,
    previousProposal: null,
    abilities: { edit: true },
    ...over,
  }) as unknown as ChangeRequestItem;

async function render(
  props: Partial<React.ComponentProps<typeof DraftEditor>> = {}
) {
  const perform = vi.fn().mockResolvedValue(makeRequest());
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  const draw = (extra: Partial<React.ComponentProps<typeof DraftEditor>>) =>
    act(async () => {
      root.render(
        <MemoryRouter>
          <ThemeProvider theme={buildLightTheme({})}>
            <DraftEditor
              request={makeRequest()}
              perform={perform}
              conflict={false}
              {...props}
              {...extra}
            />
          </ThemeProvider>
        </MemoryRouter>
      );
    });
  await draw({});
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (b) => b.textContent === label
    ) as HTMLButtonElement | undefined;
  return { container, perform, draw, button, root };
}

describe("DraftEditor", () => {
  it("disables Submit until the summary is filled", async () => {
    const { container, button } = await render();
    expect(button("Submit")?.disabled).toBe(true);

    const textarea = container.querySelector("textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!;
      setter.call(textarea, "Because");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button("Submit")?.disabled).toBe(false);
  });

  it("does not give the editor an id or an upload handler", async () => {
    const { container } = await render();
    const editor = container.querySelector("[data-testid=editor]")!;
    expect(editor.getAttribute("data-has-id")).toBe("false");
    expect(editor.getAttribute("data-has-upload")).toBe("false");
  });

  it("shows the changed-document message and Update on a 409", async () => {
    const { container, perform, draw, button } = await render({
      request: makeRequest({ summary: "Because" }),
    });
    expect(container.textContent).not.toContain(
      "The document changed while you were writing"
    );
    await act(async () => {
      button("Submit")!.click();
    });
    expect(perform).toHaveBeenCalledWith("submit");

    await draw({ conflict: true });
    expect(container.textContent).toContain(
      "The document changed while you were writing"
    );
    await act(async () => {
      button("Update")!.click();
    });
    expect(perform).toHaveBeenCalledWith("rebase");
  });

  it("shows the earlier proposal when there is one", async () => {
    const { container } = await render({
      request: makeRequest({
        previousProposal: {
          title: "A",
          content: doc,
          baseTitle: "B",
          baseContent: doc,
        } as never,
      }),
    });
    expect(container.textContent).toContain("Your earlier proposal");
    expect(container.querySelector("[data-testid=diff]")).not.toBeNull();
  });
});
