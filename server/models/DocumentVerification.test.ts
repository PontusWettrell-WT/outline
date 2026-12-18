import { VerificationStatus } from "plugins/verification/shared/types";
import {
  buildDocument,
  buildDocumentVerification,
  buildGroup,
  buildUser,
} from "@server/test/factories";
import DocumentVerification from "./DocumentVerification";

describe("DocumentVerification", () => {
  it("enforces at most one owner", async () => {
    const user = await buildUser();
    const group = await buildGroup({ teamId: user.teamId });

    await expect(
      buildDocumentVerification({
        teamId: user.teamId,
        ownerUserId: user.id,
        ownerGroupId: group.id,
      })
    ).rejects.toThrow();
  });

  it("rejects a period outside 1 to 24 months", async () => {
    const document = await buildDocument();

    await expect(
      buildDocumentVerification({
        teamId: document.teamId,
        documentId: document.id,
        periodMonths: 25,
      })
    ).rejects.toThrow();
  });

  it("findOrBuildForDocument returns an unsaved unverified row for a new document", async () => {
    const document = await buildDocument();
    const v = await DocumentVerification.findOrBuildForDocument(document);

    expect(v.isNewRecord).toBe(true);
    expect(v.documentId).toEqual(document.id);
    expect(v.teamId).toEqual(document.teamId);
    expect(v.status).toBe(VerificationStatus.Unverified);
    expect(v.isOwned).toBe(false);
  });

  it("findOrBuildForDocument returns the stored row", async () => {
    const document = await buildDocument();
    const stored = await buildDocumentVerification({
      teamId: document.teamId,
      documentId: document.id,
      status: VerificationStatus.Verified,
    });

    const found = await DocumentVerification.findOrBuildForDocument(document);
    expect(found.id).toEqual(stored.id);
    expect(found.isNewRecord).toBe(false);
    expect(found.status).toBe(VerificationStatus.Verified);
  });
});
