import { CollectionPermission, DocumentPermission } from "@shared/types";
import { Document, GroupMembership, VerificationPeriod } from "@server/models";
import {
  buildCollection,
  buildDocument,
  buildDocumentVerification,
  buildDraftDocument,
  buildGroup,
  buildGroupUser,
  buildPersonalCollection,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { DefaultVerificationPeriodMonths } from "../shared/types";
import { VerificationRules } from "./VerificationRules";

async function reload(id: string) {
  return Document.findByPk(id, { rejectOnEmpty: true });
}

describe("VerificationRules", () => {
  describe("hashOf", () => {
    it("hashOf matches contentHash for a stored document", async () => {
      const document = await reload((await buildDocument()).id);
      expect(
        VerificationRules.hashOf(document.title, document.content)
      ).toEqual(VerificationRules.contentHash(document));
    });
  });

  describe("contentHash", () => {
    it("is stable across loads and changes with title and content", async () => {
      const document = await buildDocument();
      const a = VerificationRules.contentHash(await reload(document.id));
      const b = VerificationRules.contentHash(await reload(document.id));
      expect(a).toEqual(b);

      const titled = await reload(document.id);
      titled.title = "A different title";
      await titled.save();
      const c = VerificationRules.contentHash(await reload(document.id));
      expect(c).not.toEqual(a);

      const edited = await reload(document.id);
      edited.content = {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "changed" }] },
        ],
      };
      await edited.save();
      const d = VerificationRules.contentHash(await reload(document.id));
      expect(d).not.toEqual(c);
    });

    it("ignores comments on text and on images", async () => {
      const image = {
        type: "image",
        attrs: { src: "/images/a.png", alt: null },
      };
      const document = await buildDocument({
        content: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Hello " },
                { type: "text", text: "world", marks: [{ type: "bold" }] },
              ],
            },
            image,
          ],
        },
      });
      const before = VerificationRules.contentHash(await reload(document.id));

      const commented = await reload(document.id);
      commented.content = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Hel" },
              {
                type: "text",
                text: "lo ",
                marks: [{ type: "comment", attrs: { id: "c1", userId: "u1" } }],
              },
              {
                type: "text",
                text: "world",
                marks: [
                  { type: "bold" },
                  {
                    type: "comment",
                    attrs: { id: "c1", userId: "u1", resolved: true },
                  },
                ],
              },
            ],
          },
          {
            ...image,
            attrs: {
              ...image.attrs,
              marks: [{ type: "comment", attrs: { id: "c2", userId: "u1" } }],
            },
          },
        ],
      };
      await commented.save();
      expect(VerificationRules.contentHash(await reload(document.id))).toEqual(
        before
      );

      const edited = await reload(document.id);
      edited.content = {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Hello there" }],
          },
          image,
        ],
      };
      await edited.save();
      expect(
        VerificationRules.contentHash(await reload(document.id))
      ).not.toEqual(before);
    });

    it("ignores icon and fullWidth", async () => {
      const document = await buildDocument();
      const before = VerificationRules.contentHash(await reload(document.id));
      const changed = await reload(document.id);
      changed.icon = "🚀";
      changed.fullWidth = !changed.fullWidth;
      await changed.save();
      expect(VerificationRules.contentHash(await reload(document.id))).toEqual(
        before
      );
    });
  });

  describe("isEligible", () => {
    it("is true for a published document in a shared collection", async () => {
      const document = await buildDocument();
      expect(
        await VerificationRules.isEligible(await reload(document.id))
      ).toBe(true);
    });

    it("is false for a draft", async () => {
      const user = await buildUser();
      const document = await buildDraftDocument({
        teamId: user.teamId,
        userId: user.id,
      });
      expect(
        await VerificationRules.isEligible(await reload(document.id))
      ).toBe(false);
    });

    it("is false for a template", async () => {
      const document = await buildDocument();
      const loaded = await reload(document.id);
      loaded.template = true;
      expect(await VerificationRules.isEligible(loaded)).toBe(false);
    });

    it("is false in a personal collection", async () => {
      const user = await buildUser();
      const collection = await buildPersonalCollection(user);
      const document = await buildDocument({
        teamId: user.teamId,
        userId: user.id,
        collectionId: collection.id,
      });
      expect(
        await VerificationRules.isEligible(await reload(document.id))
      ).toBe(false);
    });

    it("is false when archived", async () => {
      const document = await buildDocument();
      const loaded = await reload(document.id);
      loaded.archivedAt = new Date();
      await loaded.save();
      expect(
        await VerificationRules.isEligible(await reload(document.id))
      ).toBe(false);
    });

    it("is false when deleted", async () => {
      const document = await buildDocument();
      const loaded = await reload(document.id);
      await loaded.destroy();
      expect(await VerificationRules.isEligible(loaded)).toBe(false);
    });
  });

  describe("effectivePeriodMonths and validUntil", () => {
    it("falls back through document, collection, team and default", async () => {
      const verification = await buildDocumentVerification();
      const document = await reload(verification.documentId);
      expect(
        await VerificationRules.effectivePeriodMonths(verification, document)
      ).toEqual(DefaultVerificationPeriodMonths);

      await VerificationPeriod.create({
        teamId: document.teamId,
        collectionId: null,
        months: 12,
      });
      expect(
        await VerificationRules.effectivePeriodMonths(verification, document)
      ).toEqual(12);

      await VerificationPeriod.create({
        teamId: document.teamId,
        collectionId: document.collectionId,
        months: 3,
      });
      expect(
        await VerificationRules.effectivePeriodMonths(verification, document)
      ).toEqual(3);

      verification.periodMonths = 1;
      expect(
        await VerificationRules.effectivePeriodMonths(verification, document)
      ).toEqual(1);
    });

    it("returns null validUntil when never verified", async () => {
      const verification = await buildDocumentVerification();
      const document = await reload(verification.documentId);
      expect(await VerificationRules.validUntil(verification, document)).toBe(
        null
      );
    });

    it("clamps month-end dates", async () => {
      const verification = await buildDocumentVerification({
        verifiedAt: new Date(2026, 0, 31, 12),
        periodMonths: 1,
      });
      const document = await reload(verification.documentId);
      const result = await VerificationRules.validUntil(verification, document);
      expect(result).toEqual(new Date(2026, 1, 28, 12));
    });
  });

  describe("canVerify", () => {
    it("allows the owner user", async () => {
      const user = await buildUser();
      const verification = await buildDocumentVerification({
        teamId: user.teamId,
        ownerUserId: user.id,
      });
      expect(await VerificationRules.canVerify(user, verification)).toBe(true);
    });

    it("allows owner-group and backup-group members", async () => {
      const team = await buildTeam();
      const ownerGroup = await buildGroup({ teamId: team.id });
      const backupGroup = await buildGroup({ teamId: team.id });
      const member = await buildUser({ teamId: team.id });
      const backup = await buildUser({ teamId: team.id });
      await buildGroupUser({
        teamId: team.id,
        groupId: ownerGroup.id,
        userId: member.id,
      });
      await buildGroupUser({
        teamId: team.id,
        groupId: backupGroup.id,
        userId: backup.id,
      });
      const verification = await buildDocumentVerification({
        teamId: team.id,
        ownerGroupId: ownerGroup.id,
        backupGroupId: backupGroup.id,
      });
      expect(await VerificationRules.canVerify(member, verification)).toBe(
        true
      );
      expect(await VerificationRules.canVerify(backup, verification)).toBe(
        true
      );
      expect(await VerificationRules.isOwner(backup, verification)).toBe(false);
    });

    it("denies suspended members and non-members", async () => {
      const team = await buildTeam();
      const group = await buildGroup({ teamId: team.id });
      const suspended = await buildUser({
        teamId: team.id,
        suspendedAt: new Date(),
      });
      const outsider = await buildUser({ teamId: team.id });
      await buildGroupUser({
        teamId: team.id,
        groupId: group.id,
        userId: suspended.id,
      });
      const verification = await buildDocumentVerification({
        teamId: team.id,
        ownerGroupId: group.id,
      });
      expect(await VerificationRules.canVerify(suspended, verification)).toBe(
        false
      );
      expect(await VerificationRules.canVerify(outsider, verification)).toBe(
        false
      );
    });

    it("denies everyone when unowned", async () => {
      const user = await buildUser();
      const verification = await buildDocumentVerification({
        teamId: user.teamId,
      });
      expect(await VerificationRules.canVerify(user, verification)).toBe(false);
    });
  });

  describe("canEdit", () => {
    it("allows a user who can update the document", async () => {
      const user = await buildUser();
      const document = await buildDocument({
        teamId: user.teamId,
        userId: user.id,
      });
      expect(
        await VerificationRules.canEdit(user, await reload(document.id))
      ).toBe(true);
    });

    it("is false for a group with only read access", async () => {
      const team = await buildTeam();
      const user = await buildUser({ teamId: team.id });
      const group = await buildGroup({ teamId: team.id });
      const collection = await buildCollection({
        teamId: team.id,
        userId: user.id,
        permission: null,
      });
      await GroupMembership.create({
        groupId: group.id,
        collectionId: collection.id,
        permission: CollectionPermission.Read,
        createdById: user.id,
      });
      const document = await buildDocument({
        teamId: team.id,
        userId: user.id,
        collectionId: collection.id,
      });
      expect(
        await VerificationRules.canEdit(group, await reload(document.id))
      ).toBe(false);
    });

    it("is true for a group with write access on the collection or document", async () => {
      const team = await buildTeam();
      const user = await buildUser({ teamId: team.id });
      const group = await buildGroup({ teamId: team.id });
      const other = await buildGroup({ teamId: team.id });
      const collection = await buildCollection({
        teamId: team.id,
        userId: user.id,
        permission: null,
      });
      const document = await buildDocument({
        teamId: team.id,
        userId: user.id,
        collectionId: collection.id,
      });
      await GroupMembership.create({
        groupId: group.id,
        collectionId: collection.id,
        permission: CollectionPermission.ReadWrite,
        createdById: user.id,
      });
      await GroupMembership.create({
        groupId: other.id,
        documentId: document.id,
        permission: DocumentPermission.ReadWrite,
        createdById: user.id,
      });
      const loaded = await reload(document.id);
      expect(await VerificationRules.canEdit(group, loaded)).toBe(true);
      expect(await VerificationRules.canEdit(other, loaded)).toBe(true);
    });

    it("is true for any group when the collection is read_write", async () => {
      const team = await buildTeam();
      const group = await buildGroup({ teamId: team.id });
      const collection = await buildCollection({
        teamId: team.id,
        permission: CollectionPermission.ReadWrite,
      });
      const document = await buildDocument({
        teamId: team.id,
        collectionId: collection.id,
      });
      expect(
        await VerificationRules.canEdit(group, await reload(document.id))
      ).toBe(true);
    });
  });
});
