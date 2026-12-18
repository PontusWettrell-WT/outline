import { AuthenticationType } from "@shared/types";
import {
  Document,
  DocumentVerification,
  Event,
  Revision,
} from "@server/models";
import {
  buildDocument,
  buildDocumentVerification,
  buildGroup,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import type { DocumentEvent, GroupEvent, UserEvent } from "@server/types";
import { OutdatedReasonKind, VerificationStatus } from "../../shared/types";
import { VerificationRules } from "../VerificationRules";
import { VerificationProcessor } from "./VerificationProcessor";

/**
 * Builds a Verified document whose hash matches its stored content.
 *
 * @returns the user, document and verification.
 */
async function setupVerified() {
  const team = await buildTeam();
  const user = await buildUser({ teamId: team.id });
  const document = await buildDocument({ teamId: team.id, userId: user.id });
  const stored = await Document.findByPk(document.id, { rejectOnEmpty: true });
  const verification = await buildDocumentVerification({
    teamId: team.id,
    documentId: document.id,
    ownerUserId: user.id,
    status: VerificationStatus.Verified,
    verifiedAt: new Date(),
    verifiedById: user.id,
    verifiedHash: VerificationRules.contentHash(stored),
  });
  return { team, user, document, verification };
}

function documentEvent(
  name: "documents.update" | "documents.title_change" | "documents.restore",
  document: Document,
  actorId: string
): DocumentEvent {
  return {
    name,
    documentId: document.id,
    collectionId: document.collectionId ?? "",
    teamId: document.teamId,
    actorId,
    createdAt: new Date().toISOString(),
    ip: "127.0.0.1",
  };
}

async function reload(id: string) {
  return DocumentVerification.findByPk(id, { rejectOnEmpty: true });
}

describe("VerificationProcessor", () => {
  const processor = new VerificationProcessor();

  it("unverifies when content changed after verification", async () => {
    const { user, document, verification } = await setupVerified();
    await document.update({
      content: { type: "doc", content: [{ type: "paragraph" }] },
    });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Unverified
    );
    const event = await Event.findOne({
      where: { name: "documents.unverify", documentId: document.id },
    });
    expect(event).not.toBeNull();
  });

  it("stays verified when a stale edit event arrives after a later verify", async () => {
    const { user, document, verification } = await setupVerified();
    await document.update({
      content: { type: "doc", content: [{ type: "paragraph" }] },
    });
    const stored = await Document.findByPk(document.id, {
      rejectOnEmpty: true,
    });
    await verification.update({
      verifiedHash: VerificationRules.contentHash(stored),
    });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Verified
    );
  });

  it("unverifies when the editor saves a batch after verify", async () => {
    const { user, document, verification } = await setupVerified();
    await document.update({
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "late" }] },
        ],
      },
    });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Unverified
    );
  });

  it("stays verified when only icon or fullWidth changed", async () => {
    const { user, document, verification } = await setupVerified();
    await document.update({ icon: "beer", fullWidth: true });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Verified
    );
  });

  it("unverifies on rename", async () => {
    const { user, document, verification } = await setupVerified();
    await document.update({ title: "A new title" });

    await processor.perform(
      documentEvent("documents.title_change", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Unverified
    );
  });

  it("stays verified when a comment is added", async () => {
    const { user, document, verification } = await setupVerified();
    await document.update({
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Hello world" }],
          },
        ],
      },
    });
    const stored = await Document.findByPk(document.id, {
      rejectOnEmpty: true,
    });
    await verification.update({
      verifiedHash: VerificationRules.contentHash(stored),
    });

    await document.update({
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Hello " },
              {
                type: "text",
                text: "world",
                marks: [{ type: "comment", attrs: { id: "c1" } }],
              },
            ],
          },
        ],
      },
    });
    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Verified
    );
  });

  it("unverifies when an older revision is restored", async () => {
    const { user, document, verification } = await setupVerified();
    const revision = await Revision.buildFromDocument(document).save();
    await document.update({
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "newer" }] },
        ],
      },
    });
    const stored = await Document.findByPk(document.id, {
      rejectOnEmpty: true,
    });
    await verification.update({
      verifiedHash: VerificationRules.contentHash(stored),
    });

    await stored.restoreFromRevision(revision);
    await stored.save();
    await processor.perform({
      ...documentEvent("documents.restore", stored, user.id),
      authType: AuthenticationType.APP,
    });

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Unverified
    );
    const event = await Event.findOne({
      where: { name: "documents.unverify", documentId: document.id },
      rejectOnEmpty: true,
    });
    expect(event.authType).toEqual(AuthenticationType.APP);
  });

  it("stays verified when a document is restored from the trash", async () => {
    const { user, document, verification } = await setupVerified();

    await processor.perform(
      documentEvent("documents.restore", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Verified
    );
  });

  it("keeps outdated on edit", async () => {
    const { user, document, verification } = await setupVerified();
    await verification.update({
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Flag,
      outdatedReasonText: "Old",
      outdatedById: user.id,
    });
    await document.update({ title: "Changed" });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(verification.id)).status).toEqual(
      VerificationStatus.Outdated
    );
  });

  it("hands ownership to the backup group when the owner is suspended", async () => {
    const { team, user, verification } = await setupVerified();
    const group = await buildGroup({ teamId: team.id });
    await verification.update({ backupGroupId: group.id });
    const event: UserEvent = {
      name: "users.suspend",
      userId: user.id,
      teamId: team.id,
      actorId: user.id,
      ip: "127.0.0.1",
    };

    await processor.perform(event);

    const row = await reload(verification.id);
    expect(row.ownerUserId).toBeNull();
    expect(row.ownerGroupId).toEqual(group.id);
    expect(row.backupGroupId).toBeNull();
    expect(row.status).toEqual(VerificationStatus.Verified);
    const events = await Event.findAll({
      where: { name: "documents.owner_change", documentId: row.documentId },
    });
    expect(events).toHaveLength(1);
  });

  it("makes documents unowned and unverified when an owner without backup is deleted", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    const rows: DocumentVerification[] = [];
    for (let i = 0; i < 3; i++) {
      const document = await buildDocument({
        teamId: team.id,
        userId: user.id,
      });
      const stored = await Document.findByPk(document.id, {
        rejectOnEmpty: true,
      });
      rows.push(
        await buildDocumentVerification({
          teamId: team.id,
          documentId: document.id,
          ownerUserId: user.id,
          status: VerificationStatus.Verified,
          verifiedHash: VerificationRules.contentHash(stored),
        })
      );
    }
    const event: UserEvent = {
      name: "users.delete",
      userId: user.id,
      teamId: team.id,
      actorId: user.id,
      ip: "127.0.0.1",
    };

    await processor.perform(event);

    for (const row of rows) {
      const updated = await reload(row.id);
      expect(updated.isOwned).toBe(false);
      expect(updated.unownedAt).not.toBeNull();
      expect(updated.status).toEqual(VerificationStatus.Unverified);
    }
  });

  it("clears only the backup when the backup group is deleted", async () => {
    const { team, user, verification } = await setupVerified();
    const group = await buildGroup({ teamId: team.id });
    await verification.update({ backupGroupId: group.id });
    const event: GroupEvent = {
      name: "groups.delete",
      modelId: group.id,
      teamId: team.id,
      actorId: user.id,
      ip: "127.0.0.1",
    };

    await processor.perform(event);

    const row = await reload(verification.id);
    expect(row.backupGroupId).toBeNull();
    expect(row.ownerUserId).toEqual(user.id);
    expect(row.status).toEqual(VerificationStatus.Verified);
  });
});
