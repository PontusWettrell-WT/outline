import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { MyDocumentsResponse } from "../../../plugins/verification/shared/types";
import { client } from "~/utils/ApiClient";
import { clearMyDocumentsCache, useMyDocuments } from "./useMyDocuments";

vi.mock("~/utils/ApiClient", () => ({
  client: { post: vi.fn() },
}));

const post = vi.mocked(client.post);

function makeResponse(count: number): MyDocumentsResponse {
  return {
    attention: Array.from({ length: count }, (_, i) => ({
      id: `doc-${i}`,
    })) as unknown as MyDocumentsResponse["attention"],
    documents: [],
    changeRequests: [],
    myChangeRequests: [],
  };
}

type HookResult = ReturnType<typeof useMyDocuments>;

function renderHooks(count: number) {
  const results: HookResult[] = [];

  function Harness({ index }: { index: number }) {
    results[index] = useMyDocuments();
    return null;
  }

  const container = window.document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          ...Array.from({ length: count }, (_, index) =>
            React.createElement(Harness, { key: index, index })
          )
        )
      );
    });

  return { results, render, unmount: () => act(async () => root.unmount()) };
}

describe("useMyDocuments", () => {
  beforeEach(() => {
    clearMyDocumentsCache();
    post.mockReset();
    post.mockResolvedValue({ data: makeResponse(2) });
  });

  it("fetches once and shares the result between two hook instances", async () => {
    const hooks = renderHooks(2);
    await hooks.render();

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("/verifications.mine", {});
    expect(hooks.results[0].data?.attention).toHaveLength(2);
    expect(hooks.results[1].data?.attention).toHaveLength(2);
    await hooks.unmount();
  });

  it("refresh refetches and updates every consumer", async () => {
    const hooks = renderHooks(2);
    await hooks.render();

    post.mockResolvedValue({ data: makeResponse(5) });
    await act(async () => {
      await hooks.results[0].refresh();
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(hooks.results[0].data?.attention).toHaveLength(5);
    expect(hooks.results[1].data?.attention).toHaveLength(5);
    await hooks.unmount();
  });

  it("sets error when the request fails and keeps previous data", async () => {
    const hooks = renderHooks(1);
    await hooks.render();

    post.mockRejectedValue(new Error("boom"));
    await act(async () => {
      await hooks.results[0].refresh();
    });

    expect(hooks.results[0].error).toBe(true);
    expect(hooks.results[0].data?.attention).toHaveLength(2);

    post.mockResolvedValue({ data: makeResponse(1) });
    await act(async () => {
      await hooks.results[0].refresh();
    });

    expect(hooks.results[0].error).toBe(false);
    expect(hooks.results[0].data?.attention).toHaveLength(1);
    await hooks.unmount();
  });

  it("ignores a response that arrives after a newer one", async () => {
    const hooks = renderHooks(1);
    await hooks.render();

    let resolveSlow: (value: { data: MyDocumentsResponse }) => void = () => {};
    post.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSlow = resolve;
      })
    );
    post.mockResolvedValueOnce({ data: makeResponse(7) });

    await act(async () => {
      const slow = hooks.results[0].refresh();
      await hooks.results[0].refresh();
      resolveSlow({ data: makeResponse(3) });
      await slow;
    });

    expect(hooks.results[0].data?.attention).toHaveLength(7);
    await hooks.unmount();
  });
});
