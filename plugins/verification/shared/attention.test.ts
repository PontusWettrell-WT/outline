import {
  AttentionKind,
  ExpiringSoonDays,
  type MyDocumentItem,
  VerificationStatus,
} from "./types";
import { attentionFor, sortAttention } from "./attention";

const now = new Date("2026-12-21T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(now.getTime() + days * DAY);

function item(overrides: Partial<MyDocumentItem>): MyDocumentItem {
  return {
    documentId: "id",
    title: "Title",
    url: "/doc/title",
    collectionName: "Collection",
    status: VerificationStatus.Unverified,
    ownership: { kind: "user" },
    verifiedAt: null,
    validUntil: null,
    outdatedAt: null,
    outdatedReason: null,
    attention: null,
    ...overrides,
  };
}

describe("attentionFor", () => {
  it("flags outdated documents", () => {
    expect(attentionFor(VerificationStatus.Outdated, null, now)).toBe(
      AttentionKind.Outdated
    );
  });

  it("flags unverified documents", () => {
    expect(attentionFor(VerificationStatus.Unverified, null, now)).toBe(
      AttentionKind.Unverified
    );
  });

  it("flags verified documents expiring within the window", () => {
    expect(attentionFor(VerificationStatus.Verified, inDays(13), now)).toBe(
      AttentionKind.Expiring
    );
  });

  it("includes the boundary day", () => {
    expect(
      attentionFor(VerificationStatus.Verified, inDays(ExpiringSoonDays), now)
    ).toBe(AttentionKind.Expiring);
  });

  it("ignores verified documents expiring after the window", () => {
    expect(
      attentionFor(VerificationStatus.Verified, inDays(15), now)
    ).toBeNull();
  });

  it("ignores verified documents without an expiry", () => {
    expect(attentionFor(VerificationStatus.Verified, null, now)).toBeNull();
  });
});

describe("sortAttention", () => {
  it("orders outdated, expiring, then unverified and drops the rest", () => {
    const items = [
      item({
        documentId: "beta",
        title: "Beta",
        attention: AttentionKind.Unverified,
      }),
      item({
        documentId: "exp10",
        attention: AttentionKind.Expiring,
        validUntil: inDays(10).toISOString(),
      }),
      item({
        documentId: "out12",
        attention: AttentionKind.Outdated,
        outdatedAt: "2026-12-01T00:00:00.000Z",
      }),
      item({ documentId: "none", attention: null }),
      item({
        documentId: "exp2",
        attention: AttentionKind.Expiring,
        validUntil: inDays(2).toISOString(),
      }),
      item({
        documentId: "alpha",
        title: "alpha",
        attention: AttentionKind.Unverified,
      }),
      item({
        documentId: "out11",
        attention: AttentionKind.Outdated,
        outdatedAt: "2026-11-01T00:00:00.000Z",
      }),
    ];

    expect(sortAttention(items).map((i) => i.documentId)).toEqual([
      "out11",
      "out12",
      "exp2",
      "exp10",
      "alpha",
      "beta",
    ]);
  });

  it("keeps rows with the same missing time in a stable order", () => {
    const items = [
      item({
        documentId: "none-a",
        attention: AttentionKind.Outdated,
        outdatedAt: null,
      }),
      item({
        documentId: "none-b",
        attention: AttentionKind.Outdated,
        outdatedAt: null,
      }),
      item({
        documentId: "dated",
        attention: AttentionKind.Outdated,
        outdatedAt: "2026-11-01T00:00:00.000Z",
      }),
    ];

    expect(sortAttention(items).map((i) => i.documentId)).toEqual([
      "dated",
      "none-a",
      "none-b",
    ]);
  });
});
