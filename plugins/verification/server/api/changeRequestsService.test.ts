import { CollectionPermission } from "@shared/types";
import { ChangeRequest, Event } from "@server/models";
import type { User } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import {
  buildAdmin,
  buildApiKey,
  buildChangeRequest,
  buildCollection,
  buildDocument,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { VerificationRules } from "../VerificationRules";

const server = getTestServer();

const ServiceScopes = [
  "/api/changeRequests.serviceDocument",
  "/api/changeRequests.serviceCreate",
  "/api/changeRequests.serviceUpdate",
  "/api/changeRequests.serviceWithdraw",
];

async function servicePost(
  path: string,
  user: User,
  body: Record<string, unknown> = {},
  scope: string[] = ServiceScopes,
) {
  const apiKey = await buildApiKey({ userId: user.id, scope });
  return server.post(path, {
    body,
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
  const document = await buildDocument({
    teamId: team.id,
    userId: owner.id,
    collectionId: collection.id,
    title: "Handbook",
    text: "Original text",
  });
  const hash = VerificationRules.contentHash(document);
  return { team, admin, owner, collection, document, hash };
}

describe("changeRequests.serviceDocument", () => {
  it("returns the markdown and hash of the document", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost(
      "/api/changeRequests.serviceDocument",
      admin,
      {
        documentId: document.id,
      },
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documentId).toEqual(document.id);
    expect(body.data.title).toEqual("Handbook");
    expect(body.data.text).toEqual(
      await DocumentHelper.toMarkdown(document, { includeTitle: false }),
    );
    expect(body.data.hash).toEqual(hash);
  });
});

describe("changeRequests.serviceCreate", () => {
  it("serviceCreate opens a request authored by the service", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      documentId: document.id,
      serviceName: "Maintenance Agent",
      title: "Handbook v2",
      text: "Changed text",
      summary: "Fix the text",
      baseHash: hash,
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual("open");
    expect(body.data.summary).toEqual("Fix the text");
    expect(body.data.proposalHash).toBeTruthy();

    const request = await ChangeRequest.findByPk(body.data.id, {
      rejectOnEmpty: true,
    });
    expect(request.authorUserId).toBeNull();
    expect(request.authorServiceName).toEqual("Maintenance Agent");
    expect(request.createdById).toEqual(admin.id);
    expect(request.submittedAt).toBeTruthy();
    expect(request.baseHash).toEqual(hash);
    expect(request.title).toEqual("Handbook v2");

    const event = await Event.findOne({
      where: { name: "changeRequests.create", modelId: request.id },
    });
    expect(event).toBeTruthy();
  });

  it("serviceCreate returns 409 on a stale baseHash", async () => {
    const { admin, document } = await setup();

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      documentId: document.id,
      serviceName: "Maintenance Agent",
      title: "Handbook",
      text: "Changed text",
      summary: "Fix the text",
      baseHash: "stale",
    });

    expect(res.status).toEqual(409);
    expect(
      await ChangeRequest.count({ where: { documentId: document.id } }),
    ).toEqual(0);
  });

  it("serviceCreate returns 400 when the proposal is unchanged", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      documentId: document.id,
      serviceName: "Maintenance Agent",
      title: "Handbook",
      text: await DocumentHelper.toMarkdown(document, { includeTitle: false }),
      summary: "Nothing",
      baseHash: hash,
    });

    expect(res.status).toEqual(400);
    expect(
      await ChangeRequest.count({ where: { documentId: document.id } }),
    ).toEqual(0);
  });

  it("a key scoped to the verification service routes is refused", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost(
      "/api/changeRequests.serviceCreate",
      admin,
      {
        documentId: document.id,
        serviceName: "Maintenance Agent",
        title: "Handbook",
        text: "Changed text",
        summary: "Fix",
        baseHash: hash,
      },
      ["/api/verifications.serviceExpired"],
    );

    expect(res.status).toEqual(403);
  });

  it("a non-admin key is refused", async () => {
    const { owner, document, hash } = await setup();

    const res = await servicePost("/api/changeRequests.serviceCreate", owner, {
      documentId: document.id,
      serviceName: "Maintenance Agent",
      title: "Handbook",
      text: "Changed text",
      summary: "Fix",
      baseHash: hash,
    });

    expect(res.status).toEqual(403);
  });
});

describe("changeRequests.serviceUpdate", () => {
  it("serviceUpdate redrafts a needs_rebase request back to open", async () => {
    const { team, admin, document, hash } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: admin.id,
      status: ChangeRequestStatus.NeedsRebase,
      baseHash: "old",
      summary: "Old",
    });

    const res = await servicePost("/api/changeRequests.serviceUpdate", admin, {
      id: request.id,
      title: "Handbook v3",
      text: "Newer text",
      summary: "New summary",
      baseHash: hash,
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual("open");
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Open);
    expect(request.baseHash).toEqual(hash);
    expect(request.title).toEqual("Handbook v3");
    expect(request.summary).toEqual("New summary");
  });

  it("serviceUpdate returns 409 on a stale baseHash", async () => {
    const { team, admin, document } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: admin.id,
    });

    const res = await servicePost("/api/changeRequests.serviceUpdate", admin, {
      id: request.id,
      title: "Handbook v3",
      text: "Newer text",
      summary: "New summary",
      baseHash: "stale",
    });

    expect(res.status).toEqual(409);
  });

  it("serviceUpdate of another service's request returns 403", async () => {
    const { team, admin, document, hash } = await setup();
    const otherAdmin = await buildAdmin({ teamId: team.id });
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Other Agent",
      createdById: otherAdmin.id,
    });

    const res = await servicePost("/api/changeRequests.serviceUpdate", admin, {
      id: request.id,
      title: "Handbook v3",
      text: "Newer text",
      summary: "New summary",
      baseHash: hash,
    });

    expect(res.status).toEqual(403);
  });
});

describe("changeRequests.serviceWithdraw", () => {
  it("withdraws its own request", async () => {
    const { team, admin, document } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: admin.id,
    });

    const res = await servicePost(
      "/api/changeRequests.serviceWithdraw",
      admin,
      {
        id: request.id,
      },
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual("withdrawn");
    expect(
      await Event.count({
        where: { name: "changeRequests.withdraw", modelId: request.id },
      }),
    ).toEqual(1);
  });

  it("serviceWithdraw on an ineligible document is refused", async () => {
    const { team, admin, document } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: admin.id,
    });
    await document.update({ archivedAt: new Date() });

    const res = await servicePost(
      "/api/changeRequests.serviceWithdraw",
      admin,
      {
        id: request.id,
      },
    );

    expect(res.status).toEqual(400);
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Open);
    expect(
      await Event.count({
        where: { name: "changeRequests.withdraw", modelId: request.id },
      }),
    ).toEqual(0);
  });

  it("refuses a request that is not its own", async () => {
    const { team, admin, document } = await setup();
    const person = await buildUser({ teamId: team.id });
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: person.id,
      createdById: person.id,
    });

    const res = await servicePost(
      "/api/changeRequests.serviceWithdraw",
      admin,
      {
        id: request.id,
      },
    );

    expect(res.status).toEqual(403);
  });
});
