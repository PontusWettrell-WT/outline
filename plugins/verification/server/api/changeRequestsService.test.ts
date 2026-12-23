import { CollectionPermission } from "@shared/types";
import { sequelize } from "@server/storage/database";
import {
  ChangeRequest,
  Document,
  Event,
  LinkedSource,
  MaintenanceSetting,
  SlackChannel,
} from "@server/models";
import type { User } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import {
  buildAdmin,
  buildApiKey,
  buildChangeRequest,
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
import {
  LinkedSourceKind,
  MaintenanceAgentName,
  MaintenanceMode,
} from "../../shared/types";
import type { AgentConflict } from "../../shared/types";
import { presentChangeRequestServiceItem } from "../presenters/changeRequestServiceItem";
import { ChangeRequestService } from "../ChangeRequestService";
import { VerificationRules } from "../VerificationRules";

const server = getTestServer();

const ServiceScopes = [
  "/api/changeRequests.serviceDocument",
  "/api/changeRequests.serviceCreate",
  "/api/changeRequests.serviceUpdate",
  "/api/changeRequests.serviceWithdraw",
  "/api/changeRequests.serviceRebaseDue",
];

function conflict(overrides: Partial<AgentConflict> = {}): AgentConflict {
  return {
    channelId: "C123",
    channelName: "support",
    messageTs: "1734950000.000100",
    messageText: "The office now opens at 9.",
    permalink: "https://example.slack.com/archives/C123/p1734950000000100",
    explanation: "The page says the office opens at 8.",
    pageQuote: "Original text",
    ...overrides,
  };
}

const conflicts = [conflict()];

async function servicePost(
  path: string,
  user: User,
  body: Record<string, unknown> = {},
  scope: string[] = ServiceScopes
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
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.documentId).toEqual(document.id);
    expect(body.data.title).toEqual("Handbook");
    expect(body.data.text).toEqual(
      await DocumentHelper.toMarkdown(document, { includeTitle: false })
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
      conflicts,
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
      conflicts,
    });

    expect(res.status).toEqual(409);
    expect(
      await ChangeRequest.count({ where: { documentId: document.id } })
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
      conflicts,
    });

    expect(res.status).toEqual(400);
    expect(
      await ChangeRequest.count({ where: { documentId: document.id } })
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
        conflicts,
      },
      ["/api/verifications.serviceExpired"]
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
      conflicts,
    });

    expect(res.status).toEqual(403);
  });
});

describe("changeRequests.serviceCreate conflicts", () => {
  function createBody(documentId: string, hash: string) {
    return {
      documentId,
      serviceName: "Maintenance Agent",
      title: "Handbook",
      text: "Changed text",
      summary: "#support: Fix the text",
      baseHash: hash,
    };
  }

  it("stores the conflicts on the request", async () => {
    const { admin, document, hash } = await setup();
    const stored = [conflict(), conflict({ messageTs: "1734950001.000200" })];

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      ...createBody(document.id, hash),
      conflicts: stored,
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    const request = await ChangeRequest.findByPk(body.data.id, {
      rejectOnEmpty: true,
    });
    expect(request.agentConflicts).toEqual(stored);
  });

  it("returns 400 without conflicts", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost(
      "/api/changeRequests.serviceCreate",
      admin,
      createBody(document.id, hash)
    );

    expect(res.status).toEqual(400);
  });

  it("returns 400 with an empty conflict list", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      ...createBody(document.id, hash),
      conflicts: [],
    });

    expect(res.status).toEqual(400);
  });

  it("returns 400 with 21 conflicts", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      ...createBody(document.id, hash),
      conflicts: Array.from({ length: 21 }, (_, i) =>
        conflict({ messageTs: `1734950000.${i}` })
      ),
    });

    expect(res.status).toEqual(400);
    expect(
      await ChangeRequest.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("returns 400 when a messageText is longer than 4000 characters", async () => {
    const { admin, document, hash } = await setup();

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      ...createBody(document.id, hash),
      conflicts: [conflict({ messageText: "a".repeat(4001) })],
    });

    expect(res.status).toEqual(400);
  });

  it("returns 400 when an explanation or pageQuote is longer than 2000 characters", async () => {
    const { admin, document, hash } = await setup();

    const long = await servicePost("/api/changeRequests.serviceCreate", admin, {
      ...createBody(document.id, hash),
      conflicts: [conflict({ explanation: "a".repeat(2001) })],
    });
    const quote = await servicePost(
      "/api/changeRequests.serviceCreate",
      admin,
      {
        ...createBody(document.id, hash),
        conflicts: [conflict({ pageQuote: "a".repeat(2001) })],
      }
    );

    expect(long.status).toEqual(400);
    expect(quote.status).toEqual(400);
  });
});

describe("changeRequests.serviceCreate round trip", () => {
  const OrdinaryPage = [
    "## Opening hours",
    "",
    "The office opens at **8** and closes at 17. See [the map](https://example.com/map).",
    "",
    "### Checklist",
    "",
    "- Bring your badge",
    "- Sign in at the desk",
    "",
    "1. Open the door",
    "2. Turn on the lights",
    "",
    "```",
    "npm run start",
    "```",
    "",
    "| Day | Hours |",
    "| --- | --- |",
    "| Monday | 8-17 |",
    "| Friday | 8-15 |",
    "",
    "Ask the front desk if anything is unclear.",
  ].join("\n");

  async function ordinaryDocument() {
    const { admin, owner, collection, team } = await setup();
    const document = await buildDocument({
      teamId: team.id,
      userId: owner.id,
      collectionId: collection.id,
      title: "Office",
      text: OrdinaryPage,
    });
    return { admin, document, hash: VerificationRules.contentHash(document) };
  }

  it("an ordinary page round-trips", async () => {
    const { document } = await ordinaryDocument();
    const stored = JSON.stringify(document.content);
    for (const type of [
      "heading",
      "bullet_list",
      "ordered_list",
      "code_block",
      "table",
      "link",
      "strong",
    ]) {
      expect(stored).toContain(`"type":"${type}"`);
    }

    await expect(
      ChangeRequestService.assertRoundTrips(document)
    ).resolves.toBeUndefined();
  });

  it("serviceCreate returns 200 on an ordinary page", async () => {
    const { admin, document, hash } = await ordinaryDocument();
    const text = await DocumentHelper.toMarkdown(document, {
      includeTitle: false,
    });

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      documentId: document.id,
      serviceName: "Maintenance Agent",
      title: "Office",
      text: text.replace("opens at **8**", "opens at **9**"),
      summary: "#support: The office opens at 9",
      baseHash: hash,
      conflicts: [conflict({ pageQuote: "The office opens at 8" })],
    });

    expect(res.status).toEqual(200);
  });

  /** A page with a comment on its text, which markdown does not keep. */
  async function commentedDocument() {
    const { admin, owner, collection, team } = await setup();
    const document = await buildDocument({
      teamId: team.id,
      userId: owner.id,
      collectionId: collection.id,
      title: "Handbook",
      text: "Original text",
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Original text",
                marks: [
                  {
                    type: "comment",
                    attrs: {
                      id: "5b0e5f6f-9b5e-4c1a-9a43-0f8cf4d0a001",
                      userId: owner.id,
                      resolved: false,
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    return { admin, document, hash: VerificationRules.contentHash(document) };
  }

  it("a page with content markdown drops does not round-trip", async () => {
    const { document } = await commentedDocument();

    await expect(
      ChangeRequestService.assertRoundTrips(document)
    ).rejects.toThrow("This page has content the agent can't edit safely");
  });

  it("serviceCreate returns 400 on a page that does not round-trip", async () => {
    const { admin, document, hash } = await commentedDocument();

    const res = await servicePost("/api/changeRequests.serviceCreate", admin, {
      documentId: document.id,
      serviceName: "Maintenance Agent",
      title: "Handbook",
      text: "Changed text",
      summary: "#support: Fix the text",
      baseHash: hash,
      conflicts,
    });
    const body = await res.json();

    expect(res.status).toEqual(400);
    expect(body.message).toEqual(
      "This page has content the agent can't edit safely"
    );
    expect(
      await ChangeRequest.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("serviceUpdate returns 400 on a page that does not round-trip", async () => {
    const { admin, document, hash } = await commentedDocument();
    const request = await buildChangeRequest({
      teamId: document.teamId,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: admin.id,
      status: ChangeRequestStatus.NeedsRebase,
      baseHash: "old",
    });

    const res = await servicePost("/api/changeRequests.serviceUpdate", admin, {
      id: request.id,
      title: "Handbook",
      text: "Changed text",
      summary: "#support: Fix the text",
      baseHash: hash,
      conflicts,
    });
    const body = await res.json();

    expect(res.status).toEqual(400);
    expect(body.message).toEqual(
      "This page has content the agent can't edit safely"
    );
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.NeedsRebase);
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
      conflicts,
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

  it("serviceUpdate replaces the conflicts", async () => {
    const { team, admin, document, hash } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: admin.id,
      status: ChangeRequestStatus.NeedsRebase,
      baseHash: "old",
      agentConflicts: [conflict({ messageTs: "1.1" })],
    });
    const replaced = [
      conflict({ messageTs: "2.2" }),
      conflict({ messageTs: "3.3", channelName: "ops" }),
    ];

    const res = await servicePost("/api/changeRequests.serviceUpdate", admin, {
      id: request.id,
      title: "Handbook v3",
      text: "Newer text",
      summary: "#support, #ops: New summary",
      baseHash: hash,
      conflicts: replaced,
    });

    expect(res.status).toEqual(200);
    await request.reload();
    expect(request.agentConflicts).toEqual(replaced);
  });

  it("serviceUpdate returns 400 without conflicts", async () => {
    const { team, admin, document, hash } = await setup();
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
      baseHash: hash,
    });

    expect(res.status).toEqual(400);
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
      conflicts,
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
      conflicts,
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
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual("withdrawn");
    expect(
      await Event.count({
        where: { name: "changeRequests.withdraw", modelId: request.id },
      })
    ).toEqual(1);
  });

  it("serviceWithdraw on an archived document's request succeeds", async () => {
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
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual("withdrawn");
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Withdrawn);
    expect(
      await Event.count({
        where: { name: "changeRequests.withdraw", modelId: request.id },
      })
    ).toEqual(1);
  });

  it("serviceWithdraw on a deleted document's request succeeds", async () => {
    const { team, admin, document } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: admin.id,
    });
    await document.destroy();

    const res = await servicePost(
      "/api/changeRequests.serviceWithdraw",
      admin,
      {
        id: request.id,
      }
    );
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual("withdrawn");
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Withdrawn);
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
      }
    );

    expect(res.status).toEqual(403);
  });
});

describe("changeRequests.serviceRebaseDue", () => {
  const route = "/api/changeRequests.serviceRebaseDue";

  async function agentRequest(
    ctx: Awaited<ReturnType<typeof setup>>,
    overrides: Partial<ChangeRequest> = {}
  ) {
    return buildChangeRequest({
      teamId: ctx.team.id,
      documentId: ctx.document.id,
      status: ChangeRequestStatus.NeedsRebase,
      authorUserId: null,
      authorServiceName: MaintenanceAgentName,
      agentConflicts: conflicts,
      ...overrides,
    });
  }

  async function touch(documentId: string, minutesAgo: number) {
    await sequelize.query(
      'UPDATE documents SET "updatedAt" = :at WHERE id = :id',
      {
        replacements: {
          at: new Date(Date.now() - minutesAgo * 60_000),
          id: documentId,
        },
      }
    );
  }

  async function linkChannel(
    ctx: Awaited<ReturnType<typeof setup>>,
    channelId: string,
    cached: boolean
  ) {
    if (cached) {
      await SlackChannel.create({
        teamId: ctx.team.id,
        channelId,
        name: channelId,
        syncedAt: new Date(),
      });
    }
    await LinkedSource.create({
      teamId: ctx.team.id,
      collectionId: ctx.collection.id,
      kind: LinkedSourceKind.SlackChannel,
      externalId: channelId,
      name: channelId,
      createdById: ctx.admin.id,
    });
  }

  it("lists a NeedsRebase agent request on a page updated 20 minutes ago", async () => {
    const ctx = await setup();
    await MaintenanceSetting.create({
      teamId: ctx.team.id,
      collectionId: ctx.collection.id,
      mode: MaintenanceMode.SelfMaintained,
      createdById: ctx.admin.id,
    } as never);
    const request = await agentRequest(ctx);
    await touch(ctx.document.id, 20);

    const res = await servicePost(route, ctx.admin);
    expect(res.status).toEqual(200);
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    const document = await Document.findByPk(ctx.document.id, {
      rejectOnEmpty: true,
    });
    expect(body.data[0]).toEqual({
      requestId: request.id,
      documentId: ctx.document.id,
      title: "Handbook",
      text: await DocumentHelper.toMarkdown(document, { includeTitle: false }),
      hash: VerificationRules.contentHash(document),
      eligible: true,
      maintenanceMode: "self_maintained",
      channels: [],
      conflicts,
    });
  });

  it("omits a page updated 5 minutes ago", async () => {
    const ctx = await setup();
    await agentRequest(ctx);
    await touch(ctx.document.id, 5);
    const body = await (await servicePost(route, ctx.admin)).json();
    expect(body.data).toHaveLength(0);
  });

  it("omits an Open agent request and a person's NeedsRebase request", async () => {
    const ctx = await setup();
    await agentRequest(ctx, { status: ChangeRequestStatus.Open });
    await agentRequest(ctx, {
      authorUserId: ctx.owner.id,
      authorServiceName: null,
      agentConflicts: null,
    });
    await touch(ctx.document.id, 20);
    const body = await (await servicePost(route, ctx.admin)).json();
    expect(body.data).toHaveLength(0);
  });

  it("omits a deleted document", async () => {
    const ctx = await setup();
    await agentRequest(ctx);
    await touch(ctx.document.id, 20);
    await ctx.document.destroy();
    const body = await (await servicePost(route, ctx.admin)).json();
    expect(body.data).toHaveLength(0);
  });

  it("returns eligible false for an archived document", async () => {
    const ctx = await setup();
    await agentRequest(ctx);
    await ctx.document.update({ archivedAt: new Date() });
    await touch(ctx.document.id, 20);
    const body = await (await servicePost(route, ctx.admin)).json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].eligible).toEqual(false);
  });

  it("drops a channel not in slack_channels", async () => {
    const ctx = await setup();
    await linkChannel(ctx, "C1", true);
    await linkChannel(ctx, "C2", false);
    await agentRequest(ctx);
    await touch(ctx.document.id, 20);
    const body = await (await servicePost(route, ctx.admin)).json();
    expect(body.data[0].channels).toEqual([{ channelId: "C1", name: "C1" }]);
  });

  it("is refused with the verification-scope key", async () => {
    const ctx = await setup();
    const res = await servicePost(route, ctx.admin, {}, [
      "/api/verifications.serviceDriftDue",
    ]);
    expect([401, 403]).toContain(res.status);
  });
});

describe("service item recipients for an agent request", () => {
  it("leaves a guest owner out and keeps a member owner", async () => {
    const { team, admin, document } = await setup();
    const guest = await buildGuestUser({ teamId: team.id });
    const member = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    for (const user of [guest, member]) {
      await buildGroupUser({
        teamId: team.id,
        groupId: group.id,
        userId: user.id,
      });
    }
    const verification = await buildDocumentVerification({
      teamId: team.id,
      documentId: document.id,
      ownerUserId: null,
      ownerGroupId: group.id,
    });
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: MaintenanceAgentName,
      createdById: admin.id,
      status: ChangeRequestStatus.Open,
    });
    const personRequest = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      createdById: admin.id,
      status: ChangeRequestStatus.Open,
    });

    const present = async (r: ChangeRequest) =>
      (
        await presentChangeRequestServiceItem({
          request: r,
          document,
          verification,
          event: "changeRequests.create",
          comment: null,
        })
      ).recipients.map((recipient) => recipient.email);

    expect(await present(request)).toEqual([member.email]);
    const forPerson = await present(personRequest);
    expect(forPerson).toHaveLength(2);
    expect(forPerson).toEqual(
      expect.arrayContaining([guest.email, member.email])
    );
  });
});
