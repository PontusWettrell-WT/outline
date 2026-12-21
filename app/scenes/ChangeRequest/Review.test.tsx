import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { buildLightTheme } from "@shared/styles/theme";
import type { ChangeRequestItem } from "../../../plugins/verification/shared/changeRequests";
import Review from "./components/Review";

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
vi.mock("~/components/ChangeRequests/ProposalDiff", () => ({
  default: () => <div data-testid="diff" />,
}));
vi.mock("~/components/Time", () => ({
  default: () => <span data-testid="time" />,
}));
vi.mock("./components/CommentThread", () => ({
  default: () => <div data-testid="comments" />,
}));
vi.mock("~/components/Button", () => ({
  default: ({
    children,
    onClick,
    disabled,
    type = "button",
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    type?: "button" | "submit";
  }) => (
    // oxlint-disable-next-line react/button-has-type
    <button type={type} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

const doc = { type: "doc", content: [] };
const noAbilities = {
  edit: false,
  submit: false,
  withdraw: false,
  rebase: false,
  accept: false,
  reject: false,
  comment: true,
};
const makeRequest = (
  over: Partial<ChangeRequestItem> = {},
  abilities: Partial<ChangeRequestItem["abilities"]> = {}
) =>
  ({
    id: "cr-1",
    documentId: "doc-1",
    documentUrl: "/doc/hello-abc",
    status: "open",
    summary: "Fix a typo",
    author: { type: "user", id: "u2", name: "Bea" },
    title: "Hello",
    content: doc,
    proposalHash: "hash-1",
    baseTitle: "Hello",
    baseContent: doc,
    previousProposal: null,
    submittedAt: "2026-01-01T00:00:00.000Z",
    statusChangedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    acceptedBy: null,
    rejectedBy: null,
    rejectReason: null,
    ...over,
    abilities: { ...noAbilities, ...abilities },
  }) as unknown as ChangeRequestItem;

async function render(
  request: ChangeRequestItem,
  props: Partial<React.ComponentProps<typeof Review>> = {}
) {
  const perform = vi.fn().mockResolvedValue(request);
  const reload = vi.fn();
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ThemeProvider theme={buildLightTheme({})}>
          <Review
            request={request}
            perform={perform}
            reload={reload}
            conflictMessage={undefined}
            {...props}
          />
        </ThemeProvider>
      </MemoryRouter>
    );
  });
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (b) => b.textContent === label
    ) as HTMLButtonElement | undefined;
  return { container, perform, reload, button };
}

describe("Review", () => {
  it("shows Accept and Reject only with those abilities", async () => {
    const without = await render(makeRequest());
    expect(without.button("Accept")).toBeUndefined();
    expect(without.button("Reject")).toBeUndefined();
    expect(without.container.textContent).toContain("Fix a typo");
    expect(without.container.textContent).toContain("Bea");

    const withBoth = await render(
      makeRequest({}, { accept: true, reject: true })
    );
    expect(withBoth.button("Accept")).toBeDefined();
    expect(withBoth.button("Reject")).toBeDefined();
  });

  it("sends the loaded proposal hash when accepting", async () => {
    const { perform, button } = await render(
      makeRequest({}, { accept: true, reject: true })
    );
    await act(async () => {
      button("Accept")!.click();
    });
    expect(perform).toHaveBeenCalledWith("accept", { proposalHash: "hash-1" });
  });

  it("reloads and shows the message when accepting conflicts", async () => {
    const { perform, reload, button, container } = await render(
      makeRequest({}, { accept: true }),
      { conflictMessage: "The proposal changed since you opened it" }
    );
    perform.mockResolvedValue(null);
    await act(async () => {
      button("Accept")!.click();
    });
    expect(reload).toHaveBeenCalled();
    expect(container.textContent).toContain(
      "The proposal changed since you opened it"
    );
  });

  it("requires a reason before Reject is enabled", async () => {
    const { container, perform, button } = await render(
      makeRequest({}, { accept: true, reject: true })
    );
    await act(async () => {
      button("Reject")!.click();
    });
    expect(container.textContent).toContain("Reason for rejecting");
    expect(button("Reject")!.disabled).toBe(true);

    const textarea = container.querySelector("textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!;
      setter.call(textarea, "  Not now ");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button("Reject")!.disabled).toBe(false);
    await act(async () => {
      button("Reject")!.click();
    });
    expect(perform).toHaveBeenCalledWith("reject", { reason: "Not now" });
  });

  it("shows the changed-document notice for needs_rebase", async () => {
    const open = await render(makeRequest());
    expect(open.container.textContent).not.toContain(
      "The document changed since you proposed this"
    );

    const stale = await render(
      makeRequest({ status: "needs_rebase" as never }, { rebase: true })
    );
    expect(stale.container.textContent).toContain(
      "The document changed since you proposed this"
    );
    expect(stale.button("Update")).toBeDefined();
  });

  it("uses neutral copy for needs_rebase when the viewer is not the author", async () => {
    const { container } = await render(
      makeRequest({ status: "needs_rebase" as never }, { reject: true })
    );
    expect(container.textContent).not.toContain(
      "The document changed since you proposed this"
    );
    expect(container.textContent).toContain(
      "The document changed since this was proposed"
    );
  });

  it("shows who rejected a request and why, and hides comments for drafts", async () => {
    const { container } = await render(
      makeRequest({
        status: "rejected" as never,
        rejectedBy: { id: "u1", name: "Ada" },
        rejectReason: "Out of scope",
      })
    );
    expect(container.textContent).toContain("Ada");
    expect(container.textContent).toContain("Out of scope");
    expect(container.querySelector("[data-testid=comments]")).not.toBeNull();

    const draft = await render(makeRequest({ status: "draft" as never }));
    expect(draft.container.querySelector("[data-testid=comments]")).toBeNull();
  });
});
