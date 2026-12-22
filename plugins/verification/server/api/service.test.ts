import { subMonths } from "date-fns";
import { CollectionPermission } from "@shared/types";
import env from "@server/env";
import { Event } from "@server/models";
import type { ChangeRequest, DocumentVerification, User } from "@server/models";
import {
  buildAdmin,
  buildApiKey,
  buildChangeRequest,
  buildChangeRequestComment,
  buildCollection,
  buildDocument,
  buildDocumentVerification,
  buildGroup,
  buildGroupUser,
  buildGuestUser,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { OutdatedReasonKind, VerificationStatus } from "../../shared/types";

const server = getTestServer();

const ServiceScopes = [
  "/api/verifications.serviceExpired",
  "/api/verifications.serviceChanged",
  "/api/verifications.serviceInfo",
  "/api/verifications.serviceAdmins",
  "/api/verifications.markOutdated",
  "/api/verifications.serviceChangeRequest",
];

/**
 * Posts to a service route with an API key of the user scoped to the service
 * routes, as outline-kms does.
 *
 * @param path the route path.
 * @param user the owner of the API key.
 * @param options the request body.
 * @returns the response.
 */
async function servicePost(
  path: string,
  user: User,
  options: { body?: Record<string, unknown> } = {}
) {
  const apiKey = await buildApiKey({ userId: user.id, scope: ServiceScopes });
  return server.post(path, {
    ...options,
    headers: { authorization: `Bearer ${apiKey.value}` },
  });
}

async function setup() {
  const team = await buildTeam();
  const admin = await buildAdmin({ teamId: team.id });
  const owner = await buildUser({ teamId: team.id });
  const collection = await buildCollection({
    teamId: team.id,
    userId: owner.id,
    permission: CollectionPermission.ReadWrite,
  });
  return { team, admin, owner, collection };
}

async function buildVerified(
  ctx: Awaited<ReturnType<typeof setup>>,
  monthsAgo: number,
  overrides: Partial<DocumentVerification> = {}
) {
  const document = await buildDocument({
    teamId: ctx.team.id,
    userId: ctx.owner.id,
    collectionId: ctx.collection.id,
  });
  const verification = await buildDocumentVerification({
    teamId: ctx.team.id,
    documentId: document.id,
    status: VerificationStatus.Verified,
    verifiedAt: subMonths(new Date(), monthsAgo),
    ownerUserId: ctx.owner.id,
    ...overrides,
  });
  return { document, verification };
}

describe("service routes", () => {
  it.each([
    ["serviceExpired", {}],
    ["serviceChanged", { since: new Date().toISOString(), kind: "outdated" }],
    ["serviceInfo", { documentId: "6b5c1e7a-0b6e-4c64-9d57-2a2b0d0c4d11" }],
    ["serviceAdmins", {}],
    [
      "markOutdated",
      {
        documentId: "6b5c1e7a-0b6e-4c64-9d57-2a2b0d0c4d11",
        reasonKind: "expired",
      },
    ],
  ])("verifications.%s returns 403 for non-admins", async (route, body) => {
    const { team } = await setup();
    const member = await buildUser({ teamId: team.id });

    const res = await servicePost(`/api/verifications.${route}`, member, {
      body,
    });
    expect(res.status).toEqual(403);
  });

  it("returns 403 for an admin's browser session", async () => {
    const { admin } = await setup();

    const res = await server.post("/api/verifications.serviceAdmins", admin);
    expect(res.status).toEqual(403);
  });

  it.each([
    ["an unscoped key", null],
    ["a full access key", ["*"]],
    ["a write key", ["write"]],
    [
      "a key that can also call other routes",
      [...ServiceScopes, "/api/documents.list"],
    ],
  ])("returns 403 for an admin with %s", async (_name, scope) => {
    const { admin } = await setup();
    const apiKey = await buildApiKey({ userId: admin.id, scope });

    const res = await server.post("/api/verifications.serviceAdmins", {
      headers: { authorization: `Bearer ${apiKey.value}` },
    });
    expect(res.status).toEqual(403);
  });

  it("returns 200 for an admin key scoped to the service routes", async () => {
    const { admin } = await setup();

    const res = await servicePost("/api/verifications.serviceAdmins", admin);
    expect(res.status).toEqual(200);
  });

  it("never lists or changes documents of another team", async () => {
    const ctx = await setup();
    const other = await setup();
    const { document, verification } = await buildVerified(other, 7);

    const expired = await servicePost(
      "/api/verifications.serviceExpired",
      ctx.admin
    );
    const expiredBody = await expired.json();
    expect(expired.status).toEqual(200);
    expect(expiredBody.data).toEqual([]);

    const info = await servicePost(
      "/api/verifications.serviceInfo",
      ctx.admin,
      {
        body: { documentId: document.id },
      }
    );
    expect(info.status).toEqual(404);

    const mark = await servicePost(
      "/api/verifications.markOutdated",
      ctx.admin,
      {
        body: { documentId: document.id, reasonKind: "drift" },
      }
    );
    expect(mark.status).toEqual(404);
    await verification.reload();
    expect(verification.status).toEqual(VerificationStatus.Verified);
  });
});

describe("#verifications.serviceExpired", () => {
  it("lists expired documents and skips ineligible or current ones", async () => {
    const ctx = await setup();
    const expired = await buildVerified(ctx, 7, {
      status: VerificationStatus.Unverified,
    });
    const current = await buildVerified(ctx, 5);
    const archived = await buildVerified(ctx, 7);
    await archived.document.update({ archivedAt: new Date() });
    const trashed = await buildVerified(ctx, 7);
    await trashed.document.destroy();
    const personal = await buildCollection({
      teamId: ctx.team.id,
      userId: ctx.owner.id,
      ownerId: ctx.owner.id,
      permission: null,
    });
    const inPersonal = await buildDocument({
      teamId: ctx.team.id,
      userId: ctx.owner.id,
      collectionId: personal.id,
    });
    await buildDocumentVerification({
      teamId: ctx.team.id,
      documentId: inPersonal.id,
      status: VerificationStatus.Verified,
      verifiedAt: subMonths(new Date(), 12),
    });
    const neverVerified = await buildDocument({
      teamId: ctx.team.id,
      userId: ctx.owner.id,
      collectionId: ctx.collection.id,
    });
    await buildDocumentVerification({
      teamId: ctx.team.id,
      documentId: neverVerified.id,
    });

    const res = await servicePost(
      "/api/verifications.serviceExpired",
      ctx.admin,
      {
        body: {},
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    const ids = body.data.map((i: { documentId: string }) => i.documentId);
    expect(ids).toEqual([expired.document.id]);
    expect(ids).not.toContain(current.document.id);
    expect(body.data[0].owners).toEqual([
      { name: ctx.owner.name, email: ctx.owner.email },
    ]);
    expect(body.data[0].collectionName).toEqual(ctx.collection.name);
    expect(body.data[0].url).toContain(expired.document.path);

    // Restoring the archived document brings it back.
    await archived.document.update({ archivedAt: null });
    const again = await servicePost(
      "/api/verifications.serviceExpired",
      ctx.admin,
      {
        body: {},
      }
    );
    const againBody = await again.json();
    expect(
      againBody.data.map((i: { documentId: string }) => i.documentId)
    ).toContain(archived.document.id);
  });

  it("honors the collection period and includes private collections", async () => {
    const ctx = await setup();
    const priv = await buildCollection({
      teamId: ctx.team.id,
      userId: ctx.owner.id,
      permission: null,
    });
    const document = await buildDocument({
      teamId: ctx.team.id,
      userId: ctx.owner.id,
      collectionId: priv.id,
    });
    await buildDocumentVerification({
      teamId: ctx.team.id,
      documentId: document.id,
      status: VerificationStatus.Verified,
      verifiedAt: subMonths(new Date(), 7),
    });
    const longer = await buildVerified(ctx, 7, { periodMonths: 12 });

    const res = await servicePost(
      "/api/verifications.serviceExpired",
      ctx.admin,
      {
        body: {},
      }
    );
    const body = await res.json();
    const ids = body.data.map((i: { documentId: string }) => i.documentId);

    expect(ids).toEqual([document.id]);
    expect(ids).not.toContain(longer.document.id);
  });

  it("paginates", async () => {
    const ctx = await setup();
    await buildVerified(ctx, 8);
    await buildVerified(ctx, 9);

    const res = await servicePost(
      "/api/verifications.serviceExpired",
      ctx.admin,
      {
        body: { limit: 1, offset: 1 },
      }
    );
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.pagination.total).toEqual(2);
  });
});

describe("#verifications.markOutdated", () => {
  it("marks a document outdated and emits documents.outdate", async () => {
    const ctx = await setup();
    const { document } = await buildVerified(ctx, 7);

    const res = await servicePost(
      "/api/verifications.markOutdated",
      ctx.admin,
      {
        body: { documentId: document.id, reasonKind: "expired" },
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(VerificationStatus.Outdated);
    expect(body.data.outdatedReason.kind).toEqual(OutdatedReasonKind.Expired);
    const event = await Event.findOne({
      where: { name: "documents.outdate", documentId: document.id },
    });
    expect(event).toBeTruthy();
  });

  it("does nothing for expired when the document was just verified", async () => {
    const ctx = await setup();
    const { document, verification } = await buildVerified(ctx, 0);

    const res = await servicePost(
      "/api/verifications.markOutdated",
      ctx.admin,
      { body: { documentId: document.id, reasonKind: "expired" } }
    );

    expect(res.status).toEqual(200);
    await verification.reload();
    expect(verification.status).toEqual(VerificationStatus.Verified);
    expect(verification.outdatedAt).toBeNull();
    expect(
      await Event.count({
        where: { name: "documents.outdate", documentId: document.id },
      })
    ).toEqual(0);
  });

  it("does nothing for expired when the document was never verified", async () => {
    const ctx = await setup();
    const { document, verification } = await buildVerified(ctx, 0, {
      status: VerificationStatus.Unverified,
      verifiedAt: null,
    });

    const res = await servicePost(
      "/api/verifications.markOutdated",
      ctx.admin,
      { body: { documentId: document.id, reasonKind: "expired" } }
    );

    expect(res.status).toEqual(200);
    await verification.reload();
    expect(verification.status).toEqual(VerificationStatus.Unverified);
    expect(
      await Event.count({
        where: { name: "documents.outdate", documentId: document.id },
      })
    ).toEqual(0);
  });

  it("keeps the original reason when already outdated", async () => {
    const ctx = await setup();
    const { document, verification } = await buildVerified(ctx, 7, {
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Flag,
      outdatedReasonText: "Wrong",
    });

    const res = await servicePost(
      "/api/verifications.markOutdated",
      ctx.admin,
      {
        body: { documentId: document.id, reasonKind: "drift" },
      }
    );

    expect(res.status).toEqual(200);
    await verification.reload();
    expect(verification.outdatedReasonKind).toEqual(OutdatedReasonKind.Flag);
    expect(verification.outdatedReasonText).toEqual("Wrong");
    expect(
      await Event.count({
        where: { name: "documents.outdate", documentId: document.id },
      })
    ).toEqual(0);
  });

  it("rejects fields that could raise trust", async () => {
    const ctx = await setup();
    const { document, verification } = await buildVerified(ctx, 7, {
      status: VerificationStatus.Unverified,
    });

    const res = await servicePost(
      "/api/verifications.markOutdated",
      ctx.admin,
      {
        body: {
          documentId: document.id,
          reasonKind: "expired",
          status: "verified",
        },
      }
    );

    expect(res.status).toEqual(400);
    await verification.reload();
    expect(verification.status).toEqual(VerificationStatus.Unverified);
  });

  it("never yields verified from any state", async () => {
    const ctx = await setup();
    for (const status of Object.values(VerificationStatus)) {
      const { document, verification } = await buildVerified(ctx, 1, {
        status,
      });
      await servicePost("/api/verifications.markOutdated", ctx.admin, {
        body: { documentId: document.id, reasonKind: "drift" },
      });
      await verification.reload();
      expect(verification.status).toEqual(VerificationStatus.Outdated);
    }
  });
});

describe("owners", () => {
  it("lists only active members of a group owner", async () => {
    const ctx = await setup();
    const group = await buildGroup({ teamId: ctx.team.id });
    const active = await buildUser({ teamId: ctx.team.id });
    const suspended = await buildUser({
      teamId: ctx.team.id,
      suspendedAt: new Date(),
    });
    await buildGroupUser({
      groupId: group.id,
      userId: active.id,
      teamId: ctx.team.id,
    });
    await buildGroupUser({
      groupId: group.id,
      userId: suspended.id,
      teamId: ctx.team.id,
    });
    const { document } = await buildVerified(ctx, 1, {
      ownerUserId: null,
      ownerGroupId: group.id,
    });

    const res = await servicePost("/api/verifications.serviceInfo", ctx.admin, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.owners).toEqual([
      { name: active.name, email: active.email },
    ]);
  });
});

describe("#verifications.serviceChanged", () => {
  it("returns only documents made unowned since the given time", async () => {
    const ctx = await setup();
    const recent = await buildVerified(ctx, 1, {
      ownerUserId: null,
      status: VerificationStatus.Unverified,
      unownedAt: new Date(),
    });
    await buildVerified(ctx, 1, {
      ownerUserId: null,
      status: VerificationStatus.Unverified,
      unownedAt: subMonths(new Date(), 2),
    });
    await buildVerified(ctx, 1);

    const res = await servicePost(
      "/api/verifications.serviceChanged",
      ctx.admin,
      {
        body: {
          since: subMonths(new Date(), 1).toISOString(),
          kind: "unowned",
        },
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.map((i: { documentId: string }) => i.documentId)).toEqual([
      recent.document.id,
    ]);
  });

  it("returns documents made outdated since the given time", async () => {
    const ctx = await setup();
    const recent = await buildVerified(ctx, 1, {
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Flag,
    });
    await buildVerified(ctx, 1, {
      status: VerificationStatus.Outdated,
      outdatedAt: subMonths(new Date(), 2),
      outdatedReasonKind: OutdatedReasonKind.Flag,
    });

    const res = await servicePost(
      "/api/verifications.serviceChanged",
      ctx.admin,
      {
        body: {
          since: subMonths(new Date(), 1).toISOString(),
          kind: "outdated",
        },
      }
    );
    const body = await res.json();

    expect(body.data.map((i: { documentId: string }) => i.documentId)).toEqual([
      recent.document.id,
    ]);
  });
});

describe("#verifications.serviceAdmins", () => {
  it("lists active admins of the team", async () => {
    const ctx = await setup();
    await buildAdmin({ teamId: ctx.team.id, suspendedAt: new Date() });

    const res = await servicePost(
      "/api/verifications.serviceAdmins",
      ctx.admin,
      {
        body: {},
      }
    );
    const body = await res.json();

    expect(body.data).toEqual([
      { name: ctx.admin.name, email: ctx.admin.email },
    ]);
  });
});

describe("outdatedReason.by", () => {
  it("names the flagger for a flag and is null for an expired reason", async () => {
    const ctx = await setup();
    const flagged = await buildVerified(ctx, 1, {
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Flag,
      outdatedReasonText: "Wrong",
      outdatedById: ctx.owner.id,
    });
    const expired = await buildVerified(ctx, 7);
    await servicePost("/api/verifications.markOutdated", ctx.admin, {
      body: { documentId: expired.document.id, reasonKind: "expired" },
    });

    const flaggedRes = await servicePost(
      "/api/verifications.serviceInfo",
      ctx.admin,
      { body: { documentId: flagged.document.id } }
    );
    const expiredRes = await servicePost(
      "/api/verifications.serviceInfo",
      ctx.admin,
      { body: { documentId: expired.document.id } }
    );

    expect((await flaggedRes.json()).data.outdatedReason.by).toEqual({
      id: ctx.owner.id,
      name: ctx.owner.name,
    });
    expect((await expiredRes.json()).data.outdatedReason.by).toBeNull();
  });
});

describe("drift reason text for a guest owner", () => {
  const text = "#ops: Pricing changed https://acme.slack.com/archives/C1/p1";

  it("is null for a guest owner and kept for a member owner", async () => {
    const ctx = await setup();
    const guest = await buildGuestUser({ teamId: ctx.team.id });
    const drift = {
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Drift,
      outdatedReasonText: text,
    };
    const forGuest = await buildVerified(ctx, 1, {
      ...drift,
      ownerUserId: guest.id,
    });
    const forMember = await buildVerified(ctx, 1, drift);

    const guestRes = await servicePost(
      "/api/verifications.serviceInfo",
      ctx.admin,
      { body: { documentId: forGuest.document.id } }
    );
    const memberRes = await servicePost(
      "/api/verifications.serviceInfo",
      ctx.admin,
      { body: { documentId: forMember.document.id } }
    );

    expect((await guestRes.json()).data.outdatedReason).toMatchObject({
      kind: OutdatedReasonKind.Drift,
      text: null,
    });
    expect((await memberRes.json()).data.outdatedReason.text).toEqual(text);
  });
});

describe("drift reason text for a group owner", () => {
  const text = "#ops: Pricing changed https://acme.slack.com/archives/C1/p1";

  async function build(withGuest: boolean) {
    const ctx = await setup();
    const group = await buildGroup({ teamId: ctx.team.id });
    await buildGroupUser({
      teamId: ctx.team.id,
      groupId: group.id,
      userId: ctx.owner.id,
    });
    if (withGuest) {
      const guest = await buildGuestUser({ teamId: ctx.team.id });
      await buildGroupUser({
        teamId: ctx.team.id,
        groupId: group.id,
        userId: guest.id,
      });
    }
    const { document } = await buildVerified(ctx, 1, {
      status: VerificationStatus.Outdated,
      outdatedAt: new Date(),
      outdatedReasonKind: OutdatedReasonKind.Drift,
      outdatedReasonText: text,
      ownerUserId: null,
      ownerGroupId: group.id,
    });
    const res = await servicePost("/api/verifications.serviceInfo", ctx.admin, {
      body: { documentId: document.id },
    });
    return (await res.json()).data;
  }

  it("is null when a guest is a member of the owner group", async () => {
    const data = await build(true);
    expect(data.owners).toHaveLength(2);
    expect(data.outdatedReason.text).toBeNull();
  });

  it("is kept when the owner group has only members", async () => {
    const data = await build(false);
    expect(data.outdatedReason.text).toEqual(text);
  });
});

describe("#verifications.serviceChangeRequest", () => {
  async function build(
    ctx: Awaited<ReturnType<typeof setup>>,
    overrides: Partial<ChangeRequest> = {}
  ) {
    const { document } = await buildVerified(ctx, 1);
    const author = await buildUser({ teamId: ctx.team.id });
    const request = await buildChangeRequest({
      teamId: ctx.team.id,
      documentId: document.id,
      authorUserId: author.id,
      summary: "Fix a typo",
      ...overrides,
    });
    return { document, author, request };
  }

  it("needs the service scope", async () => {
    const ctx = await setup();
    const { request } = await build(ctx);
    const apiKey = await buildApiKey({
      userId: ctx.admin.id,
      scope: ["/api/verifications.serviceInfo"],
    });

    const res = await server.post("/api/verifications.serviceChangeRequest", {
      body: { changeRequestId: request.id, event: "changeRequests.create" },
      headers: { authorization: `Bearer ${apiKey.value}` },
    });
    expect(res.status).toEqual(403);
  });

  it("returns owners for create", async () => {
    const ctx = await setup();
    const { request, document, author } = await build(ctx);

    const res = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      { body: { changeRequestId: request.id, event: "changeRequests.create" } }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.id).toEqual(request.id);
    expect(body.data.event).toEqual("changeRequests.create");
    expect(body.data.documentId).toEqual(document.id);
    expect(body.data.documentTitle).toEqual(document.title);
    expect(body.data.url).toEqual(`${env.URL}/change-requests/${request.id}`);
    expect(body.data.summary).toEqual("Fix a typo");
    expect(body.data.authorName).toEqual(author.name);
    expect(body.data.recipients).toEqual([
      { name: ctx.owner.name, email: ctx.owner.email },
    ]);
  });

  it("returns no owners for an unowned document", async () => {
    const ctx = await setup();
    const { document } = await buildVerified(ctx, 1, { ownerUserId: null });
    const request = await buildChangeRequest({
      teamId: ctx.team.id,
      documentId: document.id,
    });

    const res = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      { body: { changeRequestId: request.id, event: "changeRequests.create" } }
    );
    expect((await res.json()).data.recipients).toEqual([]);
  });

  it("returns the author for reject, with the reason", async () => {
    const ctx = await setup();
    const { request, author } = await build(ctx, {
      status: ChangeRequestStatus.Rejected,
      rejectReason: "Not now",
      statusChangedAt: new Date(),
    });

    const res = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      { body: { changeRequestId: request.id, event: "changeRequests.reject" } }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.rejectReason).toEqual("Not now");
    expect(body.data.status).toEqual("rejected");
    expect(body.data.statusChangedAt).toBeTruthy();
    expect(body.data.recipients).toEqual([
      { name: author.name, email: author.email },
    ]);
  });

  it("returns the owners for withdraw", async () => {
    const ctx = await setup();
    const { request } = await build(ctx, {
      status: ChangeRequestStatus.Withdrawn,
    });

    const res = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      {
        body: { changeRequestId: request.id, event: "changeRequests.withdraw" },
      }
    );
    expect((await res.json()).data.recipients).toEqual([
      { name: ctx.owner.name, email: ctx.owner.email },
    ]);
  });

  it("serviceChangeRequest for comment leaves out the commenter", async () => {
    const ctx = await setup();
    const { request, author } = await build(ctx);
    const comment = await buildChangeRequestComment({
      changeRequestId: request.id,
      teamId: ctx.team.id,
      userId: ctx.owner.id,
      text: "Looks fine",
    });

    const res = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      {
        body: {
          changeRequestId: request.id,
          event: "changeRequests.comment",
          commentId: comment.id,
        },
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.comment).toEqual({
      text: "Looks fine",
      authorName: ctx.owner.name,
    });
    expect(body.data.recipients).toEqual([
      { name: author.name, email: author.email },
    ]);
  });

  it("leaves out an author who can no longer read the document", async () => {
    const ctx = await setup();
    const { request } = await build(ctx, {
      status: ChangeRequestStatus.Rejected,
      rejectReason: "Not now",
      statusChangedAt: new Date(),
    });
    const comment = await buildChangeRequestComment({
      changeRequestId: request.id,
      teamId: ctx.team.id,
      userId: ctx.owner.id,
      text: "Looks fine",
    });
    // The collection becomes private: only its members, the owner, can read.
    await ctx.collection.update({ permission: null });

    const rejected = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      { body: { changeRequestId: request.id, event: "changeRequests.reject" } }
    );
    expect((await rejected.json()).data.recipients).toEqual([]);

    const commented = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      {
        body: {
          changeRequestId: request.id,
          event: "changeRequests.comment",
          commentId: comment.id,
        },
      }
    );
    expect((await commented.json()).data.recipients).toEqual([]);
  });

  it("returns no recipients for a service author's accept", async () => {
    const ctx = await setup();
    const { document } = await buildVerified(ctx, 1);
    const request = await buildChangeRequest({
      teamId: ctx.team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "outline-kms",
      createdById: ctx.admin.id,
      status: ChangeRequestStatus.Accepted,
    });

    const res = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      { body: { changeRequestId: request.id, event: "changeRequests.accept" } }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.authorName).toEqual("outline-kms");
    expect(body.data.recipients).toEqual([]);
  });

  it("returns 404 for an ineligible document", async () => {
    const ctx = await setup();
    const { request, document } = await build(ctx);
    await document.update({ archivedAt: new Date() });

    const res = await servicePost(
      "/api/verifications.serviceChangeRequest",
      ctx.admin,
      { body: { changeRequestId: request.id, event: "changeRequests.create" } }
    );
    expect(res.status).toEqual(404);
  });
});
