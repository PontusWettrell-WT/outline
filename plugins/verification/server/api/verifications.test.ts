import { addDays, addMonths, subMonths } from "date-fns";
import { CollectionPermission, DocumentPermission } from "@shared/types";
import {
  Document,
  DocumentVerification,
  Event,
  UserMembership,
  VerificationPeriod,
} from "@server/models";
import {
  buildAdmin,
  buildApiKey,
  buildChangeRequest,
  buildCollection,
  buildDocument,
  buildDocumentVerification,
  buildDraftDocument,
  buildGroup,
  buildGroupUser,
  buildGuestUser,
  buildTeam,
  buildUser,
  buildViewer,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import {
  ChangeRequestAttentionKind,
  OutdatedReasonKind,
  VerificationStatus,
  type MyChangeRequestItem,
  type MyDocumentItem,
  type UnownedDocumentItem,
} from "../../shared/types";
import { VerificationRules } from "../VerificationRules";

const server = getTestServer();

/**
 * Builds a team with a shared read-write collection and a published document.
 *
 * @returns the team, the creator of the document, the collection and document.
 */
async function setup() {
  const team = await buildTeam();
  const creator = await buildUser({ teamId: team.id });
  const collection = await buildCollection({
    teamId: team.id,
    userId: creator.id,
    permission: CollectionPermission.ReadWrite,
  });
  const document = await buildDocument({
    teamId: team.id,
    userId: creator.id,
    collectionId: collection.id,
  });
  return { team, creator, collection, document };
}

describe("#verifications.info", () => {
  it("returns an unowned, unverified and eligible document", async () => {
    const { team, document } = await setup();
    const editor = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.info", editor, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documentId).toEqual(document.id);
    expect(body.data.status).toEqual(VerificationStatus.Unverified);
    expect(body.data.owner).toBeNull();
    expect(body.data.eligible).toBe(true);
    expect(body.data.periodMonths).toEqual(6);
    expect(body.data.abilities).toEqual({
      verify: false,
      flag: true,
      assign: false,
      claim: true,
      setPeriod: false,
      proposeChange: true,
    });
  });

  it("returns openChangeRequestCount counting only Open", async () => {
    const { team, document } = await setup();
    const viewer = await buildViewer({ teamId: team.id });
    const base = { teamId: team.id, documentId: document.id };
    await buildChangeRequest({ ...base, status: ChangeRequestStatus.Open });
    await buildChangeRequest({ ...base, status: ChangeRequestStatus.Open });
    for (const status of [
      ChangeRequestStatus.Draft,
      ChangeRequestStatus.NeedsRebase,
      ChangeRequestStatus.Accepted,
      ChangeRequestStatus.Rejected,
      ChangeRequestStatus.Withdrawn,
    ]) {
      await buildChangeRequest({ ...base, status });
    }
    await buildChangeRequest({
      teamId: team.id,
      status: ChangeRequestStatus.Open,
    });

    const res = await server.post("/api/verifications.info", viewer, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.openChangeRequestCount).toEqual(2);
  });

  it("leaves agent requests out of a guest's count but not a member's", async () => {
    const { team, creator, document } = await setup();
    const guest = await buildGuestUser({ teamId: team.id });
    await UserMembership.create({
      userId: guest.id,
      documentId: document.id,
      createdById: creator.id,
      permission: DocumentPermission.Read,
    });
    const member = await buildViewer({ teamId: team.id });
    const base = { teamId: team.id, documentId: document.id };
    await buildChangeRequest({
      ...base,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: creator.id,
      status: ChangeRequestStatus.Open,
    });
    await buildChangeRequest({
      ...base,
      authorUserId: guest.id,
      createdById: guest.id,
      status: ChangeRequestStatus.Open,
    });

    const count = async (user: typeof guest) => {
      const res = await server.post("/api/verifications.info", user, {
        body: { documentId: document.id },
      });
      expect(res.status).toEqual(200);
      return (await res.json()).data.openChangeRequestCount;
    };

    expect(await count(guest)).toEqual(1);
    expect(await count(member)).toEqual(2);
  });

  it("returns proposeChange true for a viewer and false for an ineligible document", async () => {
    const { team, document } = await setup();
    const viewer = await buildViewer({ teamId: team.id });
    const admin = await buildAdmin({ teamId: team.id });
    const draft = await buildDraftDocument({
      teamId: team.id,
      userId: admin.id,
    });
    await buildChangeRequest({
      teamId: team.id,
      documentId: draft.id,
      status: ChangeRequestStatus.Open,
    });

    const ok = await server.post("/api/verifications.info", viewer, {
      body: { documentId: document.id },
    });
    const bad = await server.post("/api/verifications.info", admin, {
      body: { documentId: draft.id },
    });

    expect((await ok.json()).data.abilities.proposeChange).toBe(true);
    const badBody = await bad.json();
    expect(badBody.data.abilities.proposeChange).toBe(false);
    expect(badBody.data.openChangeRequestCount).toEqual(0);
  });

  it("returns 403 for a user who cannot read the document", async () => {
    const { document } = await setup();
    const outsider = await buildUser();

    const res = await server.post("/api/verifications.info", outsider, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
  });

  it("returns 401 without authentication", async () => {
    const { document } = await setup();

    const res = await server.post("/api/verifications.info", {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(401);
  });

  it("returns eligible false and no abilities for a draft", async () => {
    const team = await buildTeam();
    const user = await buildAdmin({ teamId: team.id });
    const document = await buildDraftDocument({
      teamId: team.id,
      userId: user.id,
    });

    const res = await server.post("/api/verifications.info", user, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.eligible).toBe(false);
    expect(Object.values(body.data.abilities).every((v) => v === false)).toBe(
      true
    );
  });
});

describe("#verifications.verify", () => {
  it("returns 403 when the document is unowned", async () => {
    const { creator, document } = await setup();

    const res = await server.post("/api/verifications.verify", creator, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
  });

  it("verifies for the owner", async () => {
    const { team, collection } = await setup();
    const owner = await buildUser({ teamId: team.id });
    const document = await buildDocument({
      teamId: team.id,
      userId: owner.id,
      collectionId: collection.id,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: document.id,
      ownerUserId: owner.id,
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Flag,
      outdatedReasonText: "Wrong",
      outdatedById: owner.id,
    });

    const res = await server.post("/api/verifications.verify", owner, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(VerificationStatus.Verified);
    expect(body.data.verifiedBy.id).toEqual(owner.id);
    expect(body.data.verifiedAt).toBeTruthy();
    expect(body.data.validUntil).toBeTruthy();
    expect(body.data.outdatedReason).toBeNull();
    expect(body.data.outdatedAt).toBeNull();

    const verification = await DocumentVerification.findOne({
      where: { documentId: document.id },
      rejectOnEmpty: true,
    });
    const reloaded = await Document.findByPk(document.id, {
      rejectOnEmpty: true,
    });
    expect(verification.verifiedHash).toEqual(
      VerificationRules.contentHash(reloaded)
    );
    expect(verification.outdatedReasonKind).toBeNull();
    expect(verification.outdatedById).toBeNull();

    const events = await Event.findAll({
      where: { name: "documents.verify", documentId: document.id },
    });
    expect(events.length).toEqual(1);
    expect(events[0].actorId).toEqual(owner.id);
    expect(events[0].data).toEqual({ status: VerificationStatus.Verified });
  });

  it("lets a backup group member verify", async () => {
    const { team, document } = await setup();
    const member = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    await buildGroupUser({
      teamId: team.id,
      groupId: group.id,
      userId: member.id,
    });
    const owner = await buildUser({ teamId: team.id });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: document.id,
      ownerUserId: owner.id,
      backupGroupId: group.id,
    });

    const res = await server.post("/api/verifications.verify", member, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(VerificationStatus.Verified);
    expect(body.data.verifiedBy.id).toEqual(member.id);
  });

  it("returns 403 for a plain editor", async () => {
    const { team, document } = await setup();
    const owner = await buildUser({ teamId: team.id });
    const editor = await buildUser({ teamId: team.id });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: document.id,
      ownerUserId: owner.id,
    });

    const res = await server.post("/api/verifications.verify", editor, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
  });

  it("returns 403 for the owner's API key and keeps the status", async () => {
    const { team, collection } = await setup();
    const owner = await buildUser({ teamId: team.id });
    const document = await buildDocument({
      teamId: team.id,
      userId: owner.id,
      collectionId: collection.id,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: document.id,
      ownerUserId: owner.id,
    });
    const apiKey = await buildApiKey({ userId: owner.id });

    const res = await server.post("/api/verifications.verify", {
      headers: { authorization: `Bearer ${apiKey.value}` },
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
    const verification = await DocumentVerification.findOne({
      where: { documentId: document.id },
      rejectOnEmpty: true,
    });
    expect(verification.status).toEqual(VerificationStatus.Unverified);
    expect(verification.verifiedAt).toBeNull();
    const events = await Event.findAll({
      where: { name: "documents.verify", documentId: document.id },
    });
    expect(events.length).toEqual(0);
  });
});

describe("#verifications.assign", () => {
  it("returns 403 for a plain editor", async () => {
    const { team, document } = await setup();
    const editor = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.assign", editor, {
      body: { documentId: document.id, ownerUserId: editor.id },
    });

    expect(res.status).toEqual(403);
  });

  it("returns 403 for an admin who cannot read the private collection", async () => {
    const team = await buildTeam();
    const creator = await buildUser({ teamId: team.id });
    const admin = await buildAdmin({ teamId: team.id });
    const collection = await buildCollection({
      teamId: team.id,
      userId: creator.id,
      permission: null,
    });
    const document = await buildDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: collection.id,
    });

    const assign = await server.post("/api/verifications.assign", admin, {
      body: { documentId: document.id, ownerUserId: creator.id },
    });
    expect(assign.status).toEqual(403);

    const setPeriod = await server.post("/api/verifications.setPeriod", admin, {
      body: { documentId: document.id, months: 3 },
    });
    expect(setPeriod.status).toEqual(403);

    const info = await server.post("/api/verifications.info", admin, {
      body: { documentId: document.id },
    });
    expect(info.status).toEqual(403);

    expect(
      await DocumentVerification.findOne({
        where: { documentId: document.id },
      })
    ).toBeNull();
  });

  it("returns 400 for an owner from another team", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    const stranger = await buildUser();

    const res = await server.post("/api/verifications.assign", admin, {
      body: { documentId: document.id, ownerUserId: stranger.id },
    });

    expect(res.status).toEqual(400);
  });

  it("returns 400 when the new owner cannot edit the document", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    const viewer = await buildViewer({ teamId: team.id });

    const res = await server.post("/api/verifications.assign", admin, {
      body: { documentId: document.id, ownerUserId: viewer.id },
    });

    expect(res.status).toEqual(400);
  });

  it("returns 400 when the backup group cannot edit the document", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const collection = await buildCollection({
      teamId: team.id,
      userId: admin.id,
      permission: CollectionPermission.Read,
    });
    const document = await buildDocument({
      teamId: team.id,
      userId: admin.id,
      collectionId: collection.id,
    });
    const group = await buildGroup({ teamId: team.id });

    const res = await server.post("/api/verifications.assign", admin, {
      body: { documentId: document.id, backupGroupId: group.id },
    });

    expect(res.status).toEqual(400);
  });

  it("returns 400 when both a user and a group owner are given", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });

    const res = await server.post("/api/verifications.assign", admin, {
      body: {
        documentId: document.id,
        ownerUserId: admin.id,
        ownerGroupId: group.id,
      },
    });

    expect(res.status).toEqual(400);
  });

  it("lets an admin assign a group owner and a backup group", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    const backup = await buildGroup({ teamId: team.id });

    const res = await server.post("/api/verifications.assign", admin, {
      body: {
        documentId: document.id,
        ownerGroupId: group.id,
        backupGroupId: backup.id,
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.owner).toEqual({
      type: "group",
      id: group.id,
      name: group.name,
    });
    expect(body.data.backupOwner).toEqual({ id: backup.id, name: backup.name });

    const events = await Event.findAll({
      where: { name: "documents.owner_change", documentId: document.id },
    });
    expect(events.length).toEqual(1);
  });

  it("lets a collection manager assign a user owner", async () => {
    const { team, collection, document } = await setup();
    const manager = await buildUser({ teamId: team.id });
    await UserMembership.create({
      userId: manager.id,
      collectionId: collection.id,
      permission: CollectionPermission.Admin,
      createdById: manager.id,
    });
    const owner = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.assign", manager, {
      body: { documentId: document.id, ownerUserId: owner.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.owner).toEqual({
      type: "user",
      id: owner.id,
      name: owner.name,
    });
  });

  it("makes a verified document unowned and unverified when the owner is removed", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    const owner = await buildUser({ teamId: team.id });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: document.id,
      ownerUserId: owner.id,
      status: VerificationStatus.Verified,
      verifiedAt: new Date(),
      verifiedById: owner.id,
    });

    const res = await server.post("/api/verifications.assign", admin, {
      body: { documentId: document.id, ownerUserId: null },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.owner).toBeNull();
    expect(body.data.status).toEqual(VerificationStatus.Unverified);

    const verification = await DocumentVerification.findOne({
      where: { documentId: document.id },
      rejectOnEmpty: true,
    });
    expect(verification.unownedAt).toBeTruthy();

    const ownerChanges = await Event.count({
      where: { name: "documents.owner_change", documentId: document.id },
    });
    const unverifies = await Event.count({
      where: { name: "documents.unverify", documentId: document.id },
    });
    expect(ownerChanges).toEqual(1);
    expect(unverifies).toEqual(1);
  });
});

describe("#verifications.claim", () => {
  it("lets an editor claim an unowned document once", async () => {
    const { team, document } = await setup();
    const editor = await buildUser({ teamId: team.id });
    const other = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.claim", editor, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.owner).toEqual({
      type: "user",
      id: editor.id,
      name: editor.name,
    });
    expect(body.data.abilities.verify).toBe(true);
    expect(body.data.abilities.claim).toBe(false);

    const second = await server.post("/api/verifications.claim", other, {
      body: { documentId: document.id },
    });
    expect(second.status).toEqual(400);

    const events = await Event.count({
      where: { name: "documents.owner_change", documentId: document.id },
    });
    expect(events).toEqual(1);
  });

  it("lets an editor claim for a group they belong to", async () => {
    const { team, document } = await setup();
    const editor = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    await buildGroupUser({
      teamId: team.id,
      groupId: group.id,
      userId: editor.id,
    });

    const res = await server.post("/api/verifications.claim", editor, {
      body: { documentId: document.id, groupId: group.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.owner).toEqual({
      type: "group",
      id: group.id,
      name: group.name,
    });
  });

  it("returns 400 for a group the actor does not belong to", async () => {
    const { team, document } = await setup();
    const editor = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });

    const res = await server.post("/api/verifications.claim", editor, {
      body: { documentId: document.id, groupId: group.id },
    });

    expect(res.status).toEqual(400);
  });

  it("returns 403 for a viewer", async () => {
    const { team, document } = await setup();
    const viewer = await buildViewer({ teamId: team.id });

    const res = await server.post("/api/verifications.claim", viewer, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
  });

  it("creates a single row when two claims race", async () => {
    const { team, document } = await setup();
    const a = await buildUser({ teamId: team.id });
    const b = await buildUser({ teamId: team.id });

    const results = await Promise.all([
      server.post("/api/verifications.claim", a, {
        body: { documentId: document.id },
      }),
      server.post("/api/verifications.claim", b, {
        body: { documentId: document.id },
      }),
    ]);

    expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
      200, 400,
    ]);
    expect(
      await DocumentVerification.count({ where: { documentId: document.id } })
    ).toEqual(1);
  });
});

describe("#verifications.flag", () => {
  it("lets a viewer flag a document", async () => {
    const { team, document } = await setup();
    const viewer = await buildViewer({ teamId: team.id });

    const res = await server.post("/api/verifications.flag", viewer, {
      body: { documentId: document.id, reason: "  The prices are old.  " },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(VerificationStatus.Outdated);
    expect(body.data.outdatedReason).toEqual({
      kind: OutdatedReasonKind.Flag,
      text: "The prices are old.",
      by: { id: viewer.id, name: viewer.name },
    });

    const events = await Event.findAll({
      where: { documentId: document.id },
      order: [["createdAt", "ASC"]],
    });
    const names = events.map((e) => e.name);
    expect(names).toEqual(["documents.flag", "documents.outdate"]);
    expect(events[1].data).toEqual({
      status: VerificationStatus.Outdated,
      reasonKind: OutdatedReasonKind.Flag,
    });
  });

  it("returns 400 for an empty reason", async () => {
    const { team, document } = await setup();
    const viewer = await buildViewer({ teamId: team.id });

    const res = await server.post("/api/verifications.flag", viewer, {
      body: { documentId: document.id, reason: "   " },
    });

    expect(res.status).toEqual(400);
  });

  it("returns 400 for a reason over 1000 characters", async () => {
    const { team, document } = await setup();
    const viewer = await buildViewer({ teamId: team.id });

    const res = await server.post("/api/verifications.flag", viewer, {
      body: { documentId: document.id, reason: "a".repeat(1001) },
    });

    expect(res.status).toEqual(400);
  });

  it("returns 403 for a user who cannot read the document", async () => {
    const { document } = await setup();
    const outsider = await buildUser();

    const res = await server.post("/api/verifications.flag", outsider, {
      body: { documentId: document.id, reason: "Wrong" },
    });

    expect(res.status).toEqual(403);
  });
});

describe("#verifications.setPeriod", () => {
  it("returns 400 for 25 months", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });

    const res = await server.post("/api/verifications.setPeriod", admin, {
      body: { documentId: document.id, months: 25 },
    });

    expect(res.status).toEqual(400);
  });

  it("returns 400 with both a document and a collection", async () => {
    const { team, collection, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });

    const res = await server.post("/api/verifications.setPeriod", admin, {
      body: { documentId: document.id, collectionId: collection.id, months: 3 },
    });

    expect(res.status).toEqual(400);
  });

  it("sets and removes a document override", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });

    const res = await server.post("/api/verifications.setPeriod", admin, {
      body: { documentId: document.id, months: 3 },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.periodMonths).toEqual(3);
    expect(body.data.periodOverrideMonths).toEqual(3);

    const removed = await server.post("/api/verifications.setPeriod", admin, {
      body: { documentId: document.id, months: null },
    });
    const removedBody = await removed.json();

    expect(removed.status).toEqual(200);
    expect(removedBody.data.periodMonths).toEqual(6);
    expect(removedBody.data.periodOverrideMonths).toBeNull();
  });

  it("returns 403 on a document for a plain editor", async () => {
    const { team, document } = await setup();
    const editor = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.setPeriod", editor, {
      body: { documentId: document.id, months: 3 },
    });

    expect(res.status).toEqual(403);
  });

  it("lets a collection manager set a collection period", async () => {
    const { team, collection } = await setup();
    const manager = await buildUser({ teamId: team.id });
    await UserMembership.create({
      userId: manager.id,
      collectionId: collection.id,
      permission: CollectionPermission.Admin,
      createdById: manager.id,
    });

    const res = await server.post("/api/verifications.setPeriod", manager, {
      body: { collectionId: collection.id, months: 3 },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data).toEqual({ months: 3, effective: 3 });

    const period = await VerificationPeriod.findOne({
      where: { teamId: team.id, collectionId: collection.id },
      rejectOnEmpty: true,
    });
    expect(period.months).toEqual(3);

    const removed = await server.post("/api/verifications.setPeriod", manager, {
      body: { collectionId: collection.id, months: null },
    });
    expect(removed.status).toEqual(200);
    expect((await removed.json()).data).toEqual({ months: null, effective: 6 });
    expect(
      await VerificationPeriod.count({
        where: { teamId: team.id, collectionId: collection.id },
      })
    ).toEqual(0);
  });

  it("returns 403 on a collection for a plain member", async () => {
    const { team, collection } = await setup();
    const member = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.setPeriod", member, {
      body: { collectionId: collection.id, months: 3 },
    });

    expect(res.status).toEqual(403);
  });

  it("lets an admin set the workspace period", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });

    const res = await server.post("/api/verifications.setPeriod", admin, {
      body: { months: 12 },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data).toEqual({ months: 12, effective: 12 });

    const again = await server.post("/api/verifications.setPeriod", admin, {
      body: { months: 9 },
    });
    expect((await again.json()).data).toEqual({ months: 9, effective: 9 });
    expect(
      await VerificationPeriod.count({
        where: { teamId: team.id, collectionId: null },
      })
    ).toEqual(1);
  });

  it("returns 403 on the workspace for a non-admin", async () => {
    const user = await buildUser();

    const res = await server.post("/api/verifications.setPeriod", user, {
      body: { months: 12 },
    });

    expect(res.status).toEqual(403);
  });
});

describe("#verifications.periods", () => {
  it("returns the default for a workspace and a collection without rows", async () => {
    const { team, collection } = await setup();
    const member = await buildUser({ teamId: team.id });

    const workspace = await server.post("/api/verifications.periods", member, {
      body: {},
    });
    expect(workspace.status).toEqual(200);
    expect((await workspace.json()).data).toEqual({
      months: null,
      effective: 6,
    });

    const res = await server.post("/api/verifications.periods", member, {
      body: { collectionId: collection.id },
    });
    expect((await res.json()).data).toEqual({ months: null, effective: 6 });
  });

  it("returns the collection period once it is set", async () => {
    const { team, collection } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    await server.post("/api/verifications.setPeriod", admin, {
      body: { collectionId: collection.id, months: 3 },
    });

    const res = await server.post("/api/verifications.periods", admin, {
      body: { collectionId: collection.id },
    });

    expect(res.status).toEqual(200);
    expect((await res.json()).data).toEqual({ months: 3, effective: 3 });
  });

  it("falls back to the workspace period for a collection", async () => {
    const { team, collection } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    await server.post("/api/verifications.setPeriod", admin, {
      body: { months: 12 },
    });

    const res = await server.post("/api/verifications.periods", admin, {
      body: { collectionId: collection.id },
    });

    expect((await res.json()).data).toEqual({ months: null, effective: 12 });
  });

  it("returns 403 for a collection the user cannot read", async () => {
    const { collection } = await setup();
    const outsider = await buildUser();

    const res = await server.post("/api/verifications.periods", outsider, {
      body: { collectionId: collection.id },
    });

    expect(res.status).toEqual(403);
  });
});

describe("writes on an ineligible document", () => {
  it("returns 400 for every write on a draft", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const document = await buildDraftDocument({
      teamId: team.id,
      userId: admin.id,
    });

    const requests: [string, Record<string, unknown>][] = [
      ["verifications.verify", {}],
      ["verifications.assign", { ownerUserId: admin.id }],
      ["verifications.claim", {}],
      ["verifications.flag", { reason: "Wrong" }],
      ["verifications.setPeriod", { months: 3 }],
    ];

    for (const [route, body] of requests) {
      const res = await server.post(`/api/${route}`, admin, {
        body: { documentId: document.id, ...body },
      });
      expect([route, res.status]).toEqual([route, 400]);
    }

    expect(
      await DocumentVerification.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });
});

describe("drift reason text visibility", () => {
  const text = "#ops: Pricing changed https://acme.slack.com/archives/C1/p1";

  it("hides the text from a guest and shows it to a member in info", async () => {
    const { team, document } = await setup();
    const member = await buildUser({ teamId: team.id });
    const guest = await buildGuestUser({ teamId: team.id });
    await UserMembership.create({
      createdById: member.id,
      documentId: document.id,
      userId: guest.id,
      permission: CollectionPermission.Read,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: document.id,
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Drift,
      outdatedReasonText: text,
    });

    const guestRes = await server.post("/api/verifications.info", guest, {
      body: { documentId: document.id },
    });
    const memberRes = await server.post("/api/verifications.info", member, {
      body: { documentId: document.id },
    });

    expect(guestRes.status).toEqual(200);
    expect((await guestRes.json()).data.outdatedReason).toMatchObject({
      kind: OutdatedReasonKind.Drift,
      text: null,
    });
    expect((await memberRes.json()).data.outdatedReason.text).toEqual(text);
  });

  it("hides the text from a guest owner in mine", async () => {
    const { team, creator, collection } = await setup();
    const guest = await buildGuestUser({ teamId: team.id });
    const doc = await buildDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: collection.id,
    });
    await UserMembership.create({
      createdById: creator.id,
      collectionId: collection.id,
      userId: guest.id,
      permission: CollectionPermission.Read,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: doc.id,
      ownerUserId: guest.id,
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Drift,
      outdatedReasonText: text,
    });
    const owner = await buildUser({ teamId: team.id });
    const memberDoc = await buildDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: collection.id,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: memberDoc.id,
      ownerUserId: owner.id,
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Drift,
      outdatedReasonText: text,
    });

    const guestRes = await server.post("/api/verifications.mine", guest, {
      body: {},
    });
    const memberRes = await server.post("/api/verifications.mine", owner, {
      body: {},
    });

    const guestItem = (await guestRes.json()).data.documents[0];
    expect(guestRes.status).toEqual(200);
    expect(guestItem.outdatedReason).toMatchObject({
      kind: OutdatedReasonKind.Drift,
      text: null,
    });
    expect(
      (await memberRes.json()).data.documents[0].outdatedReason.text
    ).toEqual(text);
  });
});

describe("#verifications.mine", () => {
  /** Builds a published document in the collection with a verification. */
  async function buildOwned(
    team: { id: string },
    collection: { id: string },
    creatorId: string,
    verification: Partial<DocumentVerification>,
    document: Partial<Document> = {}
  ) {
    const doc = await buildDocument({
      teamId: team.id,
      userId: creatorId,
      collectionId: collection.id,
      ...document,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: doc.id,
      ...verification,
    });
    return doc;
  }

  it("lists documents owned directly, through a group and as backup", async () => {
    const { team, creator, collection } = await setup();
    const user = await buildUser({ teamId: team.id });
    const ownerGroup = await buildGroup({ teamId: team.id, name: "Owners" });
    const backupGroup = await buildGroup({ teamId: team.id, name: "Backups" });
    await buildGroupUser({
      teamId: team.id,
      groupId: ownerGroup.id,
      userId: user.id,
    });
    await buildGroupUser({
      teamId: team.id,
      groupId: backupGroup.id,
      userId: user.id,
    });
    const direct = await buildOwned(
      team,
      collection,
      creator.id,
      { ownerUserId: user.id },
      { title: "A direct" }
    );
    const viaGroup = await buildOwned(
      team,
      collection,
      creator.id,
      { ownerGroupId: ownerGroup.id },
      { title: "B group" }
    );
    const viaBackup = await buildOwned(
      team,
      collection,
      creator.id,
      { ownerUserId: creator.id, backupGroupId: backupGroup.id },
      { title: "C backup" }
    );

    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documents).toHaveLength(3);
    expect(
      body.data.documents.map((d: MyDocumentItem) => [
        d.documentId,
        d.ownership,
      ])
    ).toEqual([
      [direct.id, { kind: "user" }],
      [viaGroup.id, { kind: "group", name: "Owners" }],
      [viaBackup.id, { kind: "backup", name: "Backups" }],
    ]);
    expect(body.data.documents[0].collectionName).toEqual(collection.name);
  });

  it("excludes unowned documents that only have a backup group", async () => {
    const { team, creator, collection } = await setup();
    const user = await buildUser({ teamId: team.id });
    const backupGroup = await buildGroup({ teamId: team.id });
    await buildGroupUser({
      teamId: team.id,
      groupId: backupGroup.id,
      userId: user.id,
    });
    await buildOwned(team, collection, creator.id, {
      backupGroupId: backupGroup.id,
    });

    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documents).toHaveLength(0);
  });

  it("lists a document once with the strongest ownership", async () => {
    const { team, creator, collection } = await setup();
    const user = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    await buildGroupUser({
      teamId: team.id,
      groupId: group.id,
      userId: user.id,
    });
    await buildOwned(team, collection, creator.id, {
      ownerUserId: user.id,
      backupGroupId: group.id,
    });
    const ownerGroup = await buildGroup({ teamId: team.id, name: "Both" });
    await buildGroupUser({
      teamId: team.id,
      groupId: ownerGroup.id,
      userId: user.id,
    });
    await buildOwned(team, collection, creator.id, {
      ownerGroupId: ownerGroup.id,
      backupGroupId: group.id,
    });

    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documents).toHaveLength(2);
    expect(body.data.documents.map((d: MyDocumentItem) => d.ownership)).toEqual(
      expect.arrayContaining([
        { kind: "user" },
        { kind: "group", name: "Both" },
      ])
    );
  });

  it("excludes documents in collections the user can no longer read", async () => {
    const { team, creator } = await setup();
    const user = await buildUser({ teamId: team.id });
    const collection = await buildCollection({
      teamId: team.id,
      userId: creator.id,
      permission: CollectionPermission.ReadWrite,
    });
    await buildOwned(team, collection, creator.id, { ownerUserId: user.id });

    await collection.update({ permission: null });
    await UserMembership.destroy({
      where: { collectionId: collection.id, userId: user.id },
    });

    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documents).toEqual([]);
    expect(body.data.attention).toEqual([]);
  });

  it("excludes the group's documents after the user leaves the group", async () => {
    const { team, creator, collection } = await setup();
    const user = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    const membership = await buildGroupUser({
      teamId: team.id,
      groupId: group.id,
      userId: user.id,
    });
    await buildOwned(team, collection, creator.id, {
      ownerGroupId: group.id,
    });

    await membership.destroy();
    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documents).toEqual([]);
  });

  it("excludes drafts, templates, archived and personal-collection documents", async () => {
    const { team, creator, collection } = await setup();
    const user = await buildUser({ teamId: team.id });
    const owned = { ownerUserId: user.id };
    const listed = await buildOwned(team, collection, creator.id, owned);
    await buildOwned(team, collection, creator.id, owned, {
      publishedAt: null,
    });
    await buildOwned(team, collection, creator.id, owned, { template: true });
    await buildOwned(team, collection, creator.id, owned, {
      archivedAt: new Date(),
    });
    const personal = await buildCollection({
      teamId: team.id,
      userId: user.id,
      ownerId: user.id,
      permission: null,
    });
    await buildOwned(team, personal, user.id, owned);

    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(
      body.data.documents.map((d: MyDocumentItem) => d.documentId)
    ).toEqual([listed.id]);
  });

  it("returns attention rows sorted", async () => {
    const { team, creator, collection } = await setup();
    const user = await buildUser({ teamId: team.id });
    const now = new Date();
    const owned = { ownerUserId: user.id };
    const unverified = await buildOwned(
      team,
      collection,
      creator.id,
      { ...owned, status: VerificationStatus.Unverified },
      { title: "Unverified" }
    );
    const expiring = await buildOwned(
      team,
      collection,
      creator.id,
      {
        ...owned,
        status: VerificationStatus.Verified,
        periodMonths: 1,
        verifiedAt: addDays(subMonths(now, 1), 5),
      },
      { title: "Expiring" }
    );
    await buildOwned(
      team,
      collection,
      creator.id,
      {
        ...owned,
        status: VerificationStatus.Verified,
        periodMonths: 12,
        verifiedAt: now,
      },
      { title: "Fresh" }
    );
    const outdated = await buildOwned(
      team,
      collection,
      creator.id,
      {
        ...owned,
        status: VerificationStatus.Outdated,
        outdatedAt: now,
        outdatedReasonKind: OutdatedReasonKind.Flag,
      },
      { title: "Outdated" }
    );

    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(
      body.data.attention.map((d: MyDocumentItem) => d.documentId)
    ).toEqual([outdated.id, expiring.id, unverified.id]);
    expect(body.data.attention.map((d: MyDocumentItem) => d.attention)).toEqual(
      ["outdated", "expiring", "unverified"]
    );
    expect(body.data.documents.map((d: MyDocumentItem) => d.title)).toEqual([
      "Expiring",
      "Fresh",
      "Outdated",
      "Unverified",
    ]);
  });

  it("applies the document, collection and workspace periods", async () => {
    const { team, creator, collection: collectionA } = await setup();
    const user = await buildUser({ teamId: team.id });
    const collectionB = await buildCollection({
      teamId: team.id,
      userId: creator.id,
      permission: CollectionPermission.ReadWrite,
    });
    await VerificationPeriod.create({ teamId: team.id, months: 12 });
    await VerificationPeriod.create({
      teamId: team.id,
      collectionId: collectionA.id,
      months: 1,
    });
    const verifiedAt = subMonths(new Date(), 3);
    const verified = {
      ownerUserId: user.id,
      status: VerificationStatus.Verified,
      verifiedAt,
    };
    const inA = await buildOwned(team, collectionA, creator.id, verified);
    const inB = await buildOwned(team, collectionB, creator.id, verified);
    const overridden = await buildOwned(team, collectionA, creator.id, {
      ...verified,
      periodMonths: 2,
    });

    const res = await server.post("/api/verifications.mine", user, {
      body: {},
    });
    const body = await res.json();
    const validUntil = (id: string) =>
      body.data.documents.find((d: MyDocumentItem) => d.documentId === id)
        .validUntil;

    expect(res.status).toEqual(200);
    expect(validUntil(inA.id)).toEqual(addMonths(verifiedAt, 1).toISOString());
    expect(validUntil(inB.id)).toEqual(addMonths(verifiedAt, 12).toISOString());
    expect(validUntil(overridden.id)).toEqual(
      addMonths(verifiedAt, 2).toISOString()
    );
    expect(
      body.data.attention.map((d: MyDocumentItem) => d.documentId).sort()
    ).toEqual([inA.id, overridden.id].sort());
  });

  it("returns 401 without authentication", async () => {
    const res = await server.post("/api/verifications.mine", { body: {} });

    expect(res.status).toEqual(401);
  });
  describe("change requests", () => {
    it("leaves agent requests out of a guest owner's review rows", async () => {
      const { team, creator, collection } = await setup();
      const guest = await buildGuestUser({ teamId: team.id });
      const member = await buildUser({ teamId: team.id });
      const guestOwned = await buildOwned(
        team,
        collection,
        creator.id,
        { ownerUserId: guest.id },
        { title: "Guest owned" }
      );
      const memberOwned = await buildOwned(
        team,
        collection,
        creator.id,
        { ownerUserId: member.id },
        { title: "Member owned" }
      );
      for (const document of [guestOwned, memberOwned]) {
        await buildChangeRequest({
          teamId: team.id,
          documentId: document.id,
          authorUserId: null,
          authorServiceName: "Maintenance Agent",
          createdById: creator.id,
          status: ChangeRequestStatus.Open,
          submittedAt: new Date(),
        });
      }

      const ids = async (user: typeof guest) => {
        const res = await server.post("/api/verifications.mine", user, {
          body: {},
        });
        expect(res.status).toEqual(200);
        return (await res.json()).data.changeRequests.map(
          (item: MyChangeRequestItem) => item.documentId
        );
      };

      expect(await ids(guest)).toEqual([]);
      expect(await ids(member)).toEqual([memberOwned.id]);
    });

    it("lists Open requests on owned documents as review, not the caller's own", async () => {
      const { team, creator, collection } = await setup();
      const user = await buildUser({ teamId: team.id });
      const author = await buildUser({ teamId: team.id, name: "Ada Author" });
      const owned = await buildOwned(
        team,
        collection,
        creator.id,
        { ownerUserId: user.id },
        { title: "Owned" }
      );
      const notOwned = await buildOwned(
        team,
        collection,
        creator.id,
        { ownerUserId: creator.id },
        { title: "Not owned" }
      );
      const newer = await buildChangeRequest({
        teamId: team.id,
        documentId: owned.id,
        authorUserId: author.id,
        summary: "Newer",
        submittedAt: new Date("2026-03-02T10:00:00Z"),
      });
      const older = await buildChangeRequest({
        teamId: team.id,
        documentId: owned.id,
        authorServiceName: "Docs bot",
        authorUserId: null,
        createdById: author.id,
        summary: "Older",
        submittedAt: new Date("2026-03-01T10:00:00Z"),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: owned.id,
        authorUserId: user.id,
        submittedAt: new Date(),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: owned.id,
        authorUserId: author.id,
        status: ChangeRequestStatus.Rejected,
        submittedAt: new Date(),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: notOwned.id,
        authorUserId: author.id,
        submittedAt: new Date(),
      });

      const res = await server.post("/api/verifications.mine", user, {
        body: {},
      });
      const body = await res.json();

      expect(res.status).toEqual(200);
      const items: MyChangeRequestItem[] = body.data.changeRequests;
      expect(items).toEqual([
        {
          changeRequestId: older.id,
          documentId: owned.id,
          documentTitle: "Owned",
          collectionName: collection.name,
          summary: "Older",
          authorName: "Docs bot",
          kind: ChangeRequestAttentionKind.Review,
          at: "2026-03-01T10:00:00.000Z",
        },
        {
          changeRequestId: newer.id,
          documentId: owned.id,
          documentTitle: "Owned",
          collectionName: collection.name,
          summary: "Newer",
          authorName: "Ada Author",
          kind: ChangeRequestAttentionKind.Review,
          at: "2026-03-02T10:00:00.000Z",
        },
      ]);
    });

    it("lists the caller's needs_rebase requests as needs_update", async () => {
      const { team, collection, document } = await setup();
      const user = await buildUser({ teamId: team.id });
      const other = await buildUser({ teamId: team.id });
      const first = await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.NeedsRebase,
        summary: "Mine",
        statusChangedAt: new Date("2026-03-01T10:00:00Z"),
      });
      const second = await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.NeedsRebase,
        statusChangedAt: new Date("2026-03-03T10:00:00Z"),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        authorUserId: other.id,
        status: ChangeRequestStatus.NeedsRebase,
        statusChangedAt: new Date(),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.Open,
        submittedAt: new Date(),
      });

      const res = await server.post("/api/verifications.mine", user, {
        body: {},
      });
      const body = await res.json();

      const items: MyChangeRequestItem[] = body.data.changeRequests;
      expect(items.map((i) => i.changeRequestId)).toEqual([
        second.id,
        first.id,
      ]);
      expect(items[1]).toEqual({
        changeRequestId: first.id,
        documentId: document.id,
        documentTitle: document.title,
        collectionName: collection.name,
        summary: "Mine",
        authorName: user.name,
        kind: ChangeRequestAttentionKind.NeedsUpdate,
        at: "2026-03-01T10:00:00.000Z",
      });
    });

    it("lists the caller's open requests as their own, newest first", async () => {
      const { team, collection, document } = await setup();
      const user = await buildUser({ teamId: team.id });
      const other = await buildUser({ teamId: team.id });
      const older = await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.Open,
        summary: "Older",
        submittedAt: new Date("2026-03-01T10:00:00Z"),
      });
      const newer = await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.Open,
        submittedAt: new Date("2026-03-02T10:00:00Z"),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        authorUserId: other.id,
        status: ChangeRequestStatus.Open,
        submittedAt: new Date(),
      });
      for (const status of [
        ChangeRequestStatus.Draft,
        ChangeRequestStatus.NeedsRebase,
        ChangeRequestStatus.Accepted,
        ChangeRequestStatus.Rejected,
        ChangeRequestStatus.Withdrawn,
      ]) {
        await buildChangeRequest({
          teamId: team.id,
          documentId: document.id,
          authorUserId: user.id,
          status,
          submittedAt: new Date(),
          statusChangedAt: new Date(),
        });
      }

      const res = await server.post("/api/verifications.mine", user, {
        body: {},
      });
      const body = await res.json();

      expect(res.status).toEqual(200);
      const items: MyChangeRequestItem[] = body.data.myChangeRequests;
      expect(items.map((i) => i.changeRequestId)).toEqual([newer.id, older.id]);
      expect(items[1]).toEqual({
        changeRequestId: older.id,
        documentId: document.id,
        documentTitle: document.title,
        collectionName: collection.name,
        summary: "Older",
        authorName: user.name,
        kind: ChangeRequestAttentionKind.Waiting,
        at: "2026-03-01T10:00:00.000Z",
      });
    });

    it("leaves out requests on documents that became ineligible", async () => {
      const { team, creator, collection } = await setup();
      const user = await buildUser({ teamId: team.id });
      const author = await buildUser({ teamId: team.id });
      const archived = await buildOwned(
        team,
        collection,
        creator.id,
        { ownerUserId: user.id },
        { archivedAt: new Date() }
      );
      const privateCollection = await buildCollection({
        teamId: team.id,
        userId: creator.id,
        permission: null,
      });
      const hidden = await buildDocument({
        teamId: team.id,
        userId: creator.id,
        collectionId: privateCollection.id,
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: archived.id,
        authorUserId: author.id,
        submittedAt: new Date(),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: archived.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.NeedsRebase,
        statusChangedAt: new Date(),
      });
      await buildChangeRequest({
        teamId: team.id,
        documentId: hidden.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.NeedsRebase,
        statusChangedAt: new Date(),
      });

      await buildChangeRequest({
        teamId: team.id,
        documentId: hidden.id,
        authorUserId: user.id,
        status: ChangeRequestStatus.Open,
        submittedAt: new Date(),
      });

      const res = await server.post("/api/verifications.mine", user, {
        body: {},
      });
      const body = await res.json();

      expect(res.status).toEqual(200);
      expect(body.data.changeRequests).toEqual([]);
      expect(body.data.myChangeRequests).toEqual([]);
    });
  });
});

describe("#verifications.unowned", () => {
  it("returns openChangeRequestCount", async () => {
    const { team, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    for (const status of [
      ChangeRequestStatus.Open,
      ChangeRequestStatus.Open,
      ChangeRequestStatus.NeedsRebase,
    ]) {
      await buildChangeRequest({
        teamId: team.id,
        documentId: document.id,
        status,
      });
    }

    const res = await server.post("/api/verifications.unowned", admin, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].openChangeRequestCount).toEqual(2);
  });

  it("lists eligible documents with no row and with a row without owner", async () => {
    const { team, creator, collection, document } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    const unownedAt = new Date();
    const withRow = await buildDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: collection.id,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: withRow.id,
      unownedAt,
    });
    const owned = await buildDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: collection.id,
    });
    await buildDocumentVerification({
      teamId: team.id,
      documentId: owned.id,
      ownerUserId: creator.id,
    });

    const res = await server.post("/api/verifications.unowned", admin, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.pagination.total).toEqual(2);
    const items: UnownedDocumentItem[] = body.data;
    expect(items.map((item) => item.documentId).sort()).toEqual(
      [document.id, withRow.id].sort()
    );
    const noRow = items.find((item) => item.documentId === document.id);
    const row = items.find((item) => item.documentId === withRow.id);
    expect(noRow?.unownedAt).toBeNull();
    expect(row?.unownedAt).toEqual(unownedAt.toISOString());
    expect(row?.collectionName).toEqual(collection.name);
    expect(row?.title).toEqual(withRow.title);
    expect(row?.url).toEqual(withRow.url);
  });

  it("excludes documents in a private collection the admin cannot read", async () => {
    const { team, creator } = await setup();
    const admin = await buildAdmin({ teamId: team.id });
    const privateCollection = await buildCollection({
      teamId: team.id,
      userId: creator.id,
      permission: null,
    });
    const hidden = await buildDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: privateCollection.id,
    });

    const res = await server.post("/api/verifications.unowned", admin, {
      body: {},
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(
      body.data.map((item: UnownedDocumentItem) => item.documentId)
    ).not.toContain(hidden.id);
    expect(body.pagination.total).toEqual(1);
  });

  it("returns 403 for a non-admin", async () => {
    const { team } = await setup();
    const user = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.unowned", user, {
      body: {},
    });

    expect(res.status).toEqual(403);
  });

  it("paginates", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    const collection = await buildCollection({
      teamId: team.id,
      userId: admin.id,
      permission: CollectionPermission.ReadWrite,
    });
    for (const title of ["A", "B", "C"]) {
      await buildDocument({
        teamId: team.id,
        userId: admin.id,
        collectionId: collection.id,
        title,
      });
    }

    const first = await server.post("/api/verifications.unowned", admin, {
      body: { limit: 2 },
    });
    const firstBody = await first.json();
    const second = await server.post("/api/verifications.unowned", admin, {
      body: { limit: 2, offset: 2 },
    });
    const secondBody = await second.json();

    expect(first.status).toEqual(200);
    expect(firstBody.data.map((i: UnownedDocumentItem) => i.title)).toEqual([
      "A",
      "B",
    ]);
    expect(secondBody.data.map((i: UnownedDocumentItem) => i.title)).toEqual([
      "C",
    ]);
  });
});
