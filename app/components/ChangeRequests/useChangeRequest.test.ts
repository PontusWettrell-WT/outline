import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ChangeRequestItem } from "../../../plugins/verification/shared/changeRequests";
import { client } from "~/utils/ApiClient";
import { ConflictError } from "~/utils/errors";
import { refreshMyDocuments } from "~/components/Verification/useMyDocuments";
import { useChangeRequest } from "./useChangeRequest";

vi.mock("~/utils/ApiClient", () => ({ client: { post: vi.fn() } }));
vi.mock("~/components/Verification/useMyDocuments", () => ({
  refreshMyDocuments: vi.fn(),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const post = vi.mocked(client.post);
const item = (over: Partial<ChangeRequestItem> = {}) =>
  ({ id: "cr-1", status: "draft", ...over }) as unknown as ChangeRequestItem;

type HookResult = ReturnType<typeof useChangeRequest>;

async function renderHook() {
  const ref: { current: HookResult | undefined } = { current: undefined };
  function Harness() {
    ref.current = useChangeRequest("cr-1");
    return null;
  }
  const root = createRoot(window.document.createElement("div"));
  await act(async () => {
    root.render(React.createElement(Harness));
  });
  return { ref, unmount: () => act(async () => root.unmount()) };
}

describe("useChangeRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    post.mockResolvedValue({ data: item() });
  });

  it("posts the action with the id and refreshes My documents after submit", async () => {
    const { ref, unmount } = await renderHook();
    expect(post).toHaveBeenCalledWith("/changeRequests.info", { id: "cr-1" });
    expect(ref.current?.request?.id).toBe("cr-1");

    post.mockResolvedValueOnce({ data: item({ status: "open" as never }) });
    let result: ChangeRequestItem | null | undefined = null;
    await act(async () => {
      result = await ref.current!.perform("submit");
    });

    expect(post).toHaveBeenLastCalledWith("/changeRequests.submit", {
      id: "cr-1",
    });
    expect(result).toMatchObject({ status: "open" });
    expect(ref.current?.request?.status).toBe("open");
    expect(refreshMyDocuments).toHaveBeenCalledTimes(1);

    await act(async () => {
      await ref.current!.perform("update", { summary: "Why" });
    });
    expect(post).toHaveBeenLastCalledWith("/changeRequests.update", {
      id: "cr-1",
      summary: "Why",
    });
    expect(refreshMyDocuments).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("returns null without a toast when withdrawing a draft returns no data", async () => {
    const { ref, unmount } = await renderHook();
    post.mockResolvedValueOnce({ success: true });
    let result: ChangeRequestItem | null | undefined = item();
    await act(async () => {
      result = await ref.current!.perform("withdraw");
    });
    expect(result).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
    expect(refreshMyDocuments).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("refreshes My documents after rebase", async () => {
    const { ref, unmount } = await renderHook();
    await act(async () => {
      await ref.current!.perform("rebase");
    });
    expect(refreshMyDocuments).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it("returns undefined and toasts on an error", async () => {
    const { ref, unmount } = await renderHook();
    post.mockRejectedValueOnce(new Error("Nope"));
    let result: ChangeRequestItem | null | undefined = item();
    await act(async () => {
      result = await ref.current!.perform("accept");
    });
    expect(result).toBeUndefined();
    expect(toastError).toHaveBeenCalledWith("Nope");
    expect(refreshMyDocuments).not.toHaveBeenCalled();
    expect(ref.current?.conflict).toBe(false);
    await unmount();
  });

  it("flags a conflict instead of toasting", async () => {
    const { ref, unmount } = await renderHook();
    post.mockRejectedValueOnce(new ConflictError("changed"));
    let result: ChangeRequestItem | null | undefined = item();
    await act(async () => {
      result = await ref.current!.perform("submit");
    });
    expect(result).toBeUndefined();
    expect(ref.current?.conflict).toBe(true);
    expect(toastError).not.toHaveBeenCalled();
    await unmount();
  });
});
