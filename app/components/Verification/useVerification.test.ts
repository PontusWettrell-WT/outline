import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type {
  VerificationInfo,
  VerificationStatus,
} from "../../../plugins/verification/shared/types";
import type Document from "~/models/Document";
import { client } from "~/utils/ApiClient";
import { refreshMyDocuments } from "./useMyDocuments";
import { clearVerificationCache, useVerification } from "./useVerification";

vi.mock("~/utils/ApiClient", () => ({
  client: { post: vi.fn() },
}));

vi.mock("./useMyDocuments", () => ({
  refreshMyDocuments: vi.fn(),
}));

const post = vi.mocked(client.post);

function makeInfo(status: string): VerificationInfo {
  return {
    documentId: "doc-1",
    eligible: true,
    status: status as VerificationStatus,
    owner: null,
    backupOwner: null,
    verifiedAt: null,
    verifiedBy: null,
    validUntil: null,
    outdatedAt: null,
    outdatedReason: null,
    periodMonths: 6,
    periodOverrideMonths: null,
    openChangeRequestCount: 0,
    abilities: {
      verify: true,
      flag: true,
      assign: false,
      claim: false,
      setPeriod: false,
      proposeChange: false,
    },
  };
}

function fakeDocument(id: string, updatedAt: string): Document {
  const doc: Pick<Document, "id" | "updatedAt"> = { id, updatedAt };
  return doc as Document;
}

type HookResult = ReturnType<typeof useVerification>;

function renderHook() {
  const result: { current: HookResult | undefined } = { current: undefined };

  function Harness({ document }: { document: Document }) {
    result.current = useVerification(document);
    return null;
  }

  const container = window.document.createElement("div");
  const root = createRoot(container);
  const render = (document: Document) =>
    act(async () => {
      root.render(React.createElement(Harness, { document }));
    });

  return { result, render, unmount: () => act(async () => root.unmount()) };
}

describe("useVerification", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearVerificationCache();
    post.mockReset();
    post.mockResolvedValue({ data: makeInfo("unverified") });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads the info for the document", async () => {
    const hook = renderHook();
    await hook.render(fakeDocument("doc-1", "2026-01-01"));

    expect(post).toHaveBeenCalledWith("/verifications.info", {
      documentId: "doc-1",
    });
    expect(hook.result.current?.info?.status).toBe("unverified");
    await hook.unmount();
  });

  it("refetches after updatedAt changes, waiting two seconds", async () => {
    const hook = renderHook();
    await hook.render(fakeDocument("doc-1", "2026-01-01"));
    expect(post).toHaveBeenCalledTimes(1);

    await hook.render(fakeDocument("doc-1", "2026-01-02"));
    expect(post).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1900);
    });
    expect(post).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(post).toHaveBeenCalledTimes(2);
    await hook.unmount();
  });

  it("refetches immediately when the document id changes", async () => {
    const hook = renderHook();
    await hook.render(fakeDocument("doc-1", "2026-01-01"));
    await hook.render(fakeDocument("doc-2", "2026-01-01"));

    expect(post).toHaveBeenLastCalledWith("/verifications.info", {
      documentId: "doc-2",
    });
    await hook.unmount();
  });

  it("replaces info with the response of perform", async () => {
    const hook = renderHook();
    await hook.render(fakeDocument("doc-1", "2026-01-01"));

    post.mockResolvedValueOnce({ data: makeInfo("verified") });
    await act(async () => {
      await hook.result.current?.perform("verify", {});
    });

    expect(post).toHaveBeenLastCalledWith("/verifications.verify", {
      documentId: "doc-1",
    });
    expect(hook.result.current?.info?.status).toBe("verified");
    await hook.unmount();
  });

  it("refreshes My documents after an action succeeds", async () => {
    const hook = renderHook();
    await hook.render(fakeDocument("doc-1", "2026-01-01"));
    vi.mocked(refreshMyDocuments).mockClear();

    post.mockResolvedValueOnce({ data: makeInfo("verified") });
    await act(async () => {
      await hook.result.current?.perform("verify", {});
    });

    expect(refreshMyDocuments).toHaveBeenCalledTimes(1);

    post.mockRejectedValueOnce(new Error("boom"));
    await act(async () => {
      await hook.result.current?.perform("verify", {}).catch(() => undefined);
    });

    expect(refreshMyDocuments).toHaveBeenCalledTimes(1);
    await hook.unmount();
  });

  it("shares info between hook instances of the same document", async () => {
    const a = renderHook();
    const b = renderHook();
    await a.render(fakeDocument("doc-1", "2026-01-01"));
    await b.render(fakeDocument("doc-1", "2026-01-01"));
    expect(b.result.current?.info?.status).toBe("unverified");

    post.mockResolvedValueOnce({ data: makeInfo("verified") });
    await act(async () => {
      await a.result.current?.perform("verify", {});
    });

    expect(a.result.current?.info?.status).toBe("verified");
    expect(b.result.current?.info?.status).toBe("verified");
    await a.unmount();
    await b.unmount();
  });
});
