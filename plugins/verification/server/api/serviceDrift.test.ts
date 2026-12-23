import { subHours } from "date-fns";
import { CollectionPermission } from "@shared/types";
import {
  DocumentVerification,
  DriftCheck,
  MaintenanceSetting,
  SlackChannel,
} from "@server/models";
import type { User } from "@server/models";
import { LinkedSource } from "@server/models";
import {
  buildApiKey,
  buildAdmin,
  buildChangeRequest,
  buildCollection,
  buildDocument,
  buildDocumentVerification,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import {
  LinkedSourceKind,
  MaintenanceAgentName,
  MaintenanceMode,
  OutdatedReasonKind,
  VerificationStatus,
} from "../../shared/types";
import { VerificationRules } from "../VerificationRules";

const server = getTestServer();

const ServiceScopes = [
  "/api/verifications.serviceExpired",
  "/api/verifications.serviceChanged",
  "/api/verifications.serviceInfo",
  "/api/verifications.serviceAdmins",
  "/api/verifications.markOutdated",
  "/api/verifications.serviceChangeRequest",
  "/api/verifications.serviceSyncSlackChannels",
  "/api/verifications.serviceDriftDue",
  "/api/verifications.serviceRecordDriftCheck",
];

async function servicePost(
  path: string,
  user: User,
  body: Record<string, unknown> = {}
) {
  const apiKey = await buildApiKey({ userId: user.id, scope: ServiceScopes });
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
  return { team, admin, owner, collection };
}

async function buildDoc(
  ctx: Awaited<ReturnType<typeof setup>>,
  status = VerificationStatus.Verified,
  channel: { id: string; name: string } | null = {
    id: "C1",
    name: "general",
  }
) {
  const document = await buildDocument({
    teamId: ctx.team.id,
    userId: ctx.owner.id,
    collectionId: ctx.collection.id,
  });
  const verification = await buildDocumentVerification({
    teamId: ctx.team.id,
    documentId: document.id,
    status,
    verifiedAt: new Date(),
    verifiedHash: VerificationRules.contentHash(document),
    ownerUserId: ctx.owner.id,
  });
  if (channel) {
    await linkCollection(ctx, channel);
  }
  return { document, verification };
}

async function linkCollection(
  ctx: Awaited<ReturnType<typeof setup>>,
  channel: { id: string; name: string }
) {
  const existing = await LinkedSource.findOne({
    where: { collectionId: ctx.collection.id, externalId: channel.id },
  });
  if (existing) {
    return;
  }
  await cacheChannel(ctx, channel);
  await LinkedSource.create({
    teamId: ctx.team.id,
    collectionId: ctx.collection.id,
    kind: LinkedSourceKind.SlackChannel,
    externalId: channel.id,
    name: channel.name,
    createdById: ctx.admin.id,
  });
}

/** Adds a channel to the team's cached channel list, as the hourly sync does. */
async function cacheChannel(
  ctx: Awaited<ReturnType<typeof setup>>,
  channel: { id: string; name: string }
) {
  await SlackChannel.findOrCreate({
    where: { teamId: ctx.team.id, channelId: channel.id },
    defaults: { name: channel.name, syncedAt: new Date() },
  });
}

describe("verifications.serviceSyncSlackChannels", () => {
  it("replaces the cached list", async () => {
    const { team, admin } = await setup();
    await SlackChannel.bulkCreate([
      {
        teamId: team.id,
        channelId: "C1",
        name: "old-name",
        syncedAt: new Date(),
      },
      { teamId: team.id, channelId: "C2", name: "gone", syncedAt: new Date() },
    ]);

    const res = await servicePost(
      "/api/verifications.serviceSyncSlackChannels",
      admin,
      {
        channels: [
          { channelId: "C1", name: "new-name" },
          { channelId: "C3", name: "added" },
        ],
      }
    );
    expect(res.status).toEqual(200);
    expect((await res.json()).data.count).toEqual(2);

    const rows = await SlackChannel.findAll({
      where: { teamId: team.id },
      order: [["channelId", "ASC"]],
    });
    expect(rows.map((r) => [r.channelId, r.name])).toEqual([
      ["C1", "new-name"],
      ["C3", "added"],
    ]);
  });
});

describe("verifications.serviceDriftDue", () => {
  const route = "/api/verifications.serviceDriftDue";

  it("returns a Verified document with a collection channel never checked", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);

    const res = await servicePost(route, ctx.admin);
    expect(res.status).toEqual(200);
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      documentId: document.id,
      title: document.title,
      contentHash: VerificationRules.contentHash(document),
      lastCheckedAt: null,
      channelCursors: {},
      channels: [{ channelId: "C1", name: "general" }],
    });
    expect(typeof body.data[0].text).toEqual("string");
    expect(body.data[0].verifiedAt).toBeTruthy();
  });

  it("is not due when checked 10 hours ago", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    await DriftCheck.create({
      documentId: document.id,
      teamId: ctx.team.id,
      lastCheckedAt: subHours(new Date(), 10),
      channelCursors: {},
      lastResult: "no_conflict",
    });

    const res = await servicePost(route, ctx.admin);
    expect((await res.json()).data).toHaveLength(0);
  });

  it("is due when checked 47.5 hours ago, with its cursors", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    await DriftCheck.create({
      documentId: document.id,
      teamId: ctx.team.id,
      lastCheckedAt: subHours(new Date(), 47.5),
      channelCursors: { C1: "1700000000.000100" },
      lastResult: "no_conflict",
    });

    const res = await servicePost(route, ctx.admin);
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].channelCursors).toEqual({ C1: "1700000000.000100" });
    expect(body.data[0].lastCheckedAt).toBeTruthy();
  });

  it.each([VerificationStatus.Unverified, VerificationStatus.Outdated])(
    "does not return a %s document",
    async (status) => {
      const ctx = await setup();
      await buildDoc(ctx, status);

      const res = await servicePost(route, ctx.admin);
      expect((await res.json()).data).toHaveLength(0);
    }
  );

  it("does not return a document without channels", async () => {
    const ctx = await setup();
    await buildDoc(ctx, VerificationStatus.Verified, null);

    const res = await servicePost(route, ctx.admin);
    expect((await res.json()).data).toHaveLength(0);
  });

  it("does not return a document that excludes its only channel", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    await LinkedSource.create({
      teamId: ctx.team.id,
      documentId: document.id,
      kind: LinkedSourceKind.SlackChannel,
      externalId: "C1",
      name: "general",
      excluded: true,
      createdById: ctx.admin.id,
    });

    const res = await servicePost(route, ctx.admin);
    expect((await res.json()).data).toHaveLength(0);
  });

  it("returns a document with its own channel and no collection channel", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx, VerificationStatus.Verified, null);
    await cacheChannel(ctx, { id: "C9", name: "own" });
    await LinkedSource.create({
      teamId: ctx.team.id,
      documentId: document.id,
      kind: LinkedSourceKind.SlackChannel,
      externalId: "C9",
      name: "own",
      createdById: ctx.admin.id,
    });

    const res = await servicePost(route, ctx.admin);
    expect((await res.json()).data[0].channels).toEqual([
      { channelId: "C9", name: "own" },
    ]);
  });

  it("leaves out channels no longer in the cached channel list", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    // C2 was linked, then became shared, archived or deleted, so the hourly
    // sync dropped it from the cache.
    await LinkedSource.create({
      teamId: ctx.team.id,
      documentId: document.id,
      kind: LinkedSourceKind.SlackChannel,
      externalId: "C2",
      name: "gone",
      createdById: ctx.admin.id,
    });

    const res = await servicePost(route, ctx.admin);
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].channels).toEqual([
      { channelId: "C1", name: "general" },
    ]);
  });

  it("does not return a document whose channels are all gone from the cache", async () => {
    const ctx = await setup();
    await buildDoc(ctx);
    await SlackChannel.destroy({ where: { teamId: ctx.team.id } });

    const res = await servicePost(route, ctx.admin);
    expect((await res.json()).data).toHaveLength(0);
  });
});

describe("verifications.serviceDriftDue maintenance", () => {
  const route = "/api/verifications.serviceDriftDue";
  const stored = [
    {
      channelId: "C1",
      channelName: "general",
      messageTs: "1734950000.000100",
      messageText: "The office opens at 9.",
      permalink: "https://example.slack.com/archives/C1/p1734950000000100",
      explanation: "The page says 8.",
      pageQuote: "opens at 8",
    },
  ];

  async function agentRequest(
    ctx: Awaited<ReturnType<typeof setup>>,
    documentId: string,
    status: ChangeRequestStatus,
    person = false
  ) {
    return buildChangeRequest({
      teamId: ctx.team.id,
      documentId,
      status,
      ...(person
        ? { authorUserId: ctx.owner.id }
        : {
            authorUserId: null,
            authorServiceName: MaintenanceAgentName,
            agentConflicts: stored,
          }),
    });
  }

  it("defaults to manual with no agent request", async () => {
    const ctx = await setup();
    await buildDoc(ctx);
    const res = await servicePost(route, ctx.admin);
    const body = await res.json();
    expect(body.data[0].maintenanceMode).toEqual("manual");
    expect(body.data[0].agentRequest).toBeNull();
  });

  it("returns self_maintained for a Self-maintained collection and the open agent request", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    await MaintenanceSetting.create({
      teamId: ctx.team.id,
      collectionId: ctx.collection.id,
      mode: MaintenanceMode.SelfMaintained,
      createdById: ctx.admin.id,
    } as never);
    const request = await agentRequest(
      ctx,
      document.id,
      ChangeRequestStatus.Open
    );

    const res = await servicePost(route, ctx.admin);
    const body = await res.json();
    expect(body.data[0].maintenanceMode).toEqual("self_maintained");
    expect(body.data[0].agentRequest).toEqual({
      id: request.id,
      status: "open",
      conflicts: stored,
    });
  });

  it("reports a NeedsRebase agent request", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    await agentRequest(ctx, document.id, ChangeRequestStatus.NeedsRebase);
    const body = await (await servicePost(route, ctx.admin)).json();
    expect(body.data[0].agentRequest.status).toEqual("needs_rebase");
  });

  it("returns agentRequest null for a person's request or a withdrawn one", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    await agentRequest(ctx, document.id, ChangeRequestStatus.Open, true);
    await agentRequest(ctx, document.id, ChangeRequestStatus.Withdrawn);
    const body = await (await servicePost(route, ctx.admin)).json();
    expect(body.data[0].agentRequest).toBeNull();
  });
});

describe("verifications.serviceRecordDriftCheck", () => {
  const route = "/api/verifications.serviceRecordDriftCheck";

  it("merges cursors over the stored ones", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);

    const first = await servicePost(route, ctx.admin, {
      documentId: document.id,
      checkedAt: new Date().toISOString(),
      channelCursors: { C1: "1.1", C2: "2.1" },
      result: "no_conflict",
    });
    expect(first.status).toEqual(200);

    const second = await servicePost(route, ctx.admin, {
      documentId: document.id,
      checkedAt: new Date().toISOString(),
      channelCursors: { C2: "2.2" },
      result: "conflict",
      conflict: {
        channelId: "C2",
        messageTs: "2.2",
        permalink: "https://slack.example/p",
        explanation: "Changed",
      },
    });
    expect(second.status).toEqual(200);

    const check = await DriftCheck.findByPk(document.id);
    expect(check?.channelCursors).toEqual({ C1: "1.1", C2: "2.2" });
    expect(check?.lastResult).toEqual("conflict");
    expect(check?.lastConflict).toMatchObject({ messageTs: "2.2" });
  });

  it("returns 404 for a document of another team", async () => {
    const ctx = await setup();
    const other = await setup();
    const { document } = await buildDoc(other);

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      checkedAt: new Date().toISOString(),
      channelCursors: {},
      result: "no_conflict",
    });
    expect(res.status).toEqual(404);
  });
});

describe("verifications.markOutdated with expectedHash", () => {
  const route = "/api/verifications.markOutdated";

  async function statusOf(documentId: string) {
    const v = await DocumentVerification.findOne({ where: { documentId } });
    return v?.status;
  }

  it("marks a Verified document whose hash matches", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      reasonKind: OutdatedReasonKind.Drift,
      reasonText: "#general: changed",
      expectedHash: VerificationRules.contentHash(document),
    });
    expect(res.status).toEqual(200);
    expect(await statusOf(document.id)).toEqual(VerificationStatus.Outdated);
  });

  it("leaves a Verified document alone when the hash is stale", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);
    const staleHash = VerificationRules.contentHash(document);
    await document.update({ title: "Edited meanwhile" });

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      reasonKind: OutdatedReasonKind.Drift,
      expectedHash: staleHash,
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.status).toEqual(VerificationStatus.Verified);
    expect(await statusOf(document.id)).toEqual(VerificationStatus.Verified);
  });

  it("marks when expectedVerifiedAt matches the stored verification time", async () => {
    const ctx = await setup();
    const { document, verification } = await buildDoc(ctx);

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      reasonKind: OutdatedReasonKind.Drift,
      expectedHash: VerificationRules.contentHash(document),
      expectedVerifiedAt: verification.verifiedAt!.toISOString(),
    });
    expect(res.status).toEqual(200);
    expect(await statusOf(document.id)).toEqual(VerificationStatus.Outdated);
  });

  it("leaves a document re-verified without an edit alone", async () => {
    const ctx = await setup();
    const { document, verification } = await buildDoc(ctx);
    const readAt = verification.verifiedAt!.toISOString();
    await verification.update({
      verifiedAt: new Date(verification.verifiedAt!.getTime() + 60_000),
    });

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      reasonKind: OutdatedReasonKind.Drift,
      expectedHash: VerificationRules.contentHash(document),
      expectedVerifiedAt: readAt,
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.status).toEqual(VerificationStatus.Verified);
    expect(await statusOf(document.id)).toEqual(VerificationStatus.Verified);
  });

  it("rejects an expectedVerifiedAt that is not an ISO time", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      reasonKind: OutdatedReasonKind.Drift,
      expectedVerifiedAt: "yesterday",
    });
    expect(res.status).toEqual(400);
  });

  it("leaves an Unverified document Unverified", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx, VerificationStatus.Unverified);

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      reasonKind: OutdatedReasonKind.Drift,
      expectedHash: VerificationRules.contentHash(document),
    });
    expect(res.status).toEqual(200);
    expect(await statusOf(document.id)).toEqual(VerificationStatus.Unverified);
  });

  it("behaves as before without expectedHash", async () => {
    const ctx = await setup();
    const { document } = await buildDoc(ctx);

    const res = await servicePost(route, ctx.admin, {
      documentId: document.id,
      reasonKind: OutdatedReasonKind.Drift,
    });
    expect(res.status).toEqual(200);
    expect(await statusOf(document.id)).toEqual(VerificationStatus.Outdated);
  });
});

describe("new service routes access", () => {
  const routes: [string, Record<string, unknown>][] = [
    ["serviceSyncSlackChannels", { channels: [] }],
    ["serviceDriftDue", {}],
    [
      "serviceRecordDriftCheck",
      {
        documentId: "6b5c1e7a-0b6e-4c64-9d57-2a2b0d0c4d11",
        checkedAt: new Date().toISOString(),
        channelCursors: {},
        result: "no_conflict",
      },
    ],
  ];

  it.each(routes)("%s refuses a session", async (route, body) => {
    const { admin } = await setup();
    const res = await server.post(`/api/verifications.${route}`, admin, {
      body,
    });
    expect([401, 403]).toContain(res.status);
  });

  it.each(routes)("%s refuses an unscoped key", async (route, body) => {
    const { admin } = await setup();
    const apiKey = await buildApiKey({ userId: admin.id, scope: null });
    const res = await server.post(`/api/verifications.${route}`, {
      body,
      headers: { authorization: `Bearer ${apiKey.value}` },
    });
    expect([401, 403]).toContain(res.status);
  });
});
