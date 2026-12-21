import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter, Route } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import type { ChangeRequestItem } from "../../../plugins/verification/shared/changeRequests";
import DraftEditor from "./components/DraftEditor";

const editorProps = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("react-i18next", async () => {
  const actual = await vi.importActual<typeof ReactI18next>("react-i18next");
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});
vi.mock("~/components/Editor", () => ({
  default: (props: Record<string, unknown>) => {
    editorProps.current = props;
    return (
      <div
        data-testid="editor"
        data-default={JSON.stringify(props.defaultValue)}
        data-has-id={String(props.id !== undefined)}
        data-has-upload={String(props.uploadFile !== undefined)}
      />
    );
  },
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
        <MemoryRouter initialEntries={["/change-requests/cr-1"]}>
          <Route
            path="*"
            render={({ location }) => (
              <span data-testid="location">{location.pathname}</span>
            )}
          />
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
  const location = () =>
    container.querySelector("[data-testid=location]")?.textContent;
  return { container, perform, draw, button, root, location };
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

  it("reseeds the editor after Update", async () => {
    vi.useFakeTimers();
    try {
      const oldDoc = { type: "doc", content: [{ type: "paragraph" }] };
      const newDoc = { type: "doc", content: [{ type: "heading" }] };
      const rebased = makeRequest({
        title: "Fresh",
        content: newDoc as never,
        summary: "Because",
        previousProposal: {
          title: "Hello",
          content: oldDoc,
          baseTitle: "Hello",
          baseContent: doc,
        } as never,
      });
      const { container, perform, draw, button } = await render({
        request: makeRequest({ summary: "Because", content: oldDoc as never }),
        conflict: true,
      });
      perform.mockResolvedValueOnce(rebased);
      expect(container.textContent).toContain(
        "The document changed while you were writing"
      );
      const editor = () => container.querySelector("[data-testid=editor]")!;
      expect(editor().getAttribute("data-default")).toContain("paragraph");

      // An edit made against the old base is still waiting to be saved.
      const onChange = editorProps.current.onChange as (
        value: () => unknown
      ) => void;
      await act(async () => {
        onChange(() => oldDoc);
      });

      await act(async () => {
        button("Update")!.click();
      });
      expect(perform).toHaveBeenCalledWith("rebase");
      await draw({ request: rebased, conflict: false });

      expect(editor().getAttribute("data-default")).toContain("heading");
      expect(container.textContent).not.toContain(
        "The document changed while you were writing"
      );
      expect(container.textContent).toContain("Your earlier proposal");
      expect((container.querySelector("input") as HTMLInputElement).value).toBe(
        "Fresh"
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(perform).not.toHaveBeenCalledWith("update", expect.anything());
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps an edit waiting to be saved when Update fails", async () => {
    vi.useFakeTimers();
    try {
      const editedDoc = { type: "doc", content: [{ type: "blockquote" }] };
      const { perform, button } = await render({
        request: makeRequest({ summary: "Because" }),
        conflict: true,
      });
      const onChange = editorProps.current.onChange as (
        value: () => unknown
      ) => void;
      await act(async () => {
        onChange(() => editedDoc);
      });

      perform.mockResolvedValueOnce(undefined);
      await act(async () => {
        button("Update")!.click();
      });
      expect(perform).toHaveBeenCalledWith("rebase");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(perform).toHaveBeenCalledWith(
        "update",
        expect.objectContaining({ content: editedDoc })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers Update when the server says the document changed", async () => {
    const { container, button } = await render({
      request: makeRequest({
        abilities: { edit: true, rebase: true } as never,
      }),
    });
    expect(container.textContent).toContain(
      "The document changed while you were writing"
    );
    expect(button("Update")).toBeDefined();
  });

  it("stays on the page when Withdraw fails", async () => {
    const { perform, button, location } = await render();
    perform.mockResolvedValueOnce(undefined);
    await act(async () => {
      button("Withdraw")!.click();
    });
    expect(perform).toHaveBeenCalledWith("withdraw");
    expect(location()).toBe("/change-requests/cr-1");
  });

  it("leaves for the document once a Draft is withdrawn", async () => {
    const { perform, button, location } = await render();
    // A Draft that was never submitted is deleted: no item comes back.
    perform.mockResolvedValueOnce(null);
    await act(async () => {
      button("Withdraw")!.click();
    });
    expect(location()).toBe("/doc/hello-abc");
  });
});
