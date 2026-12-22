import { CollectionPermission } from "@shared/types";
import { LinkedSource, UserMembership } from "@server/models";
import {
  buildCollection,
  buildDocument,
  buildGuestUser,
  buildLinkedSource,
  buildSlackChannel,
  buildTeam,
  buildUser,
  buildViewer,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";

const server = getTestServer();

async function setup() {
  const team = await buildTeam();
  const user = await buildUser({ teamId: team.id });
  const collection = await buildCollection({
    teamId: team.id,
    userId: user.id,
    permission: CollectionPermission.ReadWrite,
  });
  const document = await buildDocument({
    teamId: team.id,
    userId: user.id,
    collectionId: collection.id,
  });
  const channel = await buildSlackChannel({ teamId: team.id, name: "general" });
  return { team, user, collection, document, channel };
}

describe("#linkedSources.list", () => {
  it("lists the channels of a collection", async () => {
    const { team, user, collection } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      collectionId: collection.id,
      createdById: user.id,
      externalId: "C1",
      name: "eng",
    });
    const res = await server.post("/api/linkedSources.list", user, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data).toEqual([
      { channelId: "C1", name: "eng", source: "collection" },
    ]);
  });

  it("lists the effective channels of a document", async () => {
    const { team, user, collection, document } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      collectionId: collection.id,
      createdById: user.id,
      externalId: "C1",
      name: "eng",
    });
    await buildLinkedSource({
      teamId: team.id,
      documentId: document.id,
      createdById: user.id,
      externalId: "C2",
      name: "ops",
    });
    const res = await server.post("/api/linkedSources.list", user, {
      body: { documentId: document.id },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.map((c: { source: string }) => c.source)).toEqual([
      "collection",
      "document",
    ]);
  });

  it("requires exactly one of collectionId and documentId", async () => {
    const { user, collection, document } = await setup();
    const both = await server.post("/api/linkedSources.list", user, {
      body: { collectionId: collection.id, documentId: document.id },
    });
    const none = await server.post("/api/linkedSources.list", user, {
      body: {},
    });
    expect(both.status).toEqual(400);
    expect(none.status).toEqual(400);
  });

  it("rejects guests, even with access to the collection", async () => {
    const { team, user, collection, document } = await setup();
    const guest = await buildGuestUser({ teamId: team.id });
    await UserMembership.create({
      createdById: user.id,
      collectionId: collection.id,
      userId: guest.id,
      permission: CollectionPermission.Read,
    });
    const docRes = await server.post("/api/documents.info", guest, {
      body: { id: document.id },
    });
    expect(docRes.status).toEqual(200);
    for (const body of [
      { documentId: document.id },
      { collectionId: collection.id },
    ]) {
      const res = await server.post("/api/linkedSources.list", guest, {
        body,
      });
      expect(res.status).toEqual(403);
    }
  });

  it("returns 404 for a document in another team", async () => {
    const { user } = await setup();
    const other = await setup();
    const res = await server.post("/api/linkedSources.list", user, {
      body: { documentId: other.document.id },
    });
    expect(res.status).toEqual(404);
  });
});

describe("#linkedSources.create", () => {
  it("links a channel to a collection, copying the cached name", async () => {
    const { user, collection, channel } = await setup();
    const res = await server.post("/api/linkedSources.create", user, {
      body: { collectionId: collection.id, channelId: channel.channelId },
    });
    expect(res.status).toEqual(200);
    const row = await LinkedSource.findOne({
      where: { collectionId: collection.id, externalId: channel.channelId },
    });
    expect(row?.name).toEqual("general");
    expect(row?.excluded).toEqual(false);
  });

  it("requires update permission on the collection", async () => {
    const { team, collection, channel } = await setup();
    const viewer = await buildViewer({ teamId: team.id });
    const res = await server.post("/api/linkedSources.create", viewer, {
      body: { collectionId: collection.id, channelId: channel.channelId },
    });
    expect(res.status).toEqual(403);
  });

  it("rejects an unknown channel", async () => {
    const { user, collection } = await setup();
    const res = await server.post("/api/linkedSources.create", user, {
      body: { collectionId: collection.id, channelId: "CNOPE" },
    });
    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(body.message).toContain("Unknown Slack channel");
  });

  it("rejects a channel from another team", async () => {
    const { user, collection } = await setup();
    const other = await setup();
    const res = await server.post("/api/linkedSources.create", user, {
      body: {
        collectionId: collection.id,
        channelId: other.channel.channelId,
      },
    });
    expect(res.status).toEqual(400);
  });

  it("rejects a channel already linked on the collection", async () => {
    const { team, user, collection, document, channel } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      collectionId: collection.id,
      createdById: user.id,
      externalId: channel.channelId,
      name: channel.name,
    });
    const res = await server.post("/api/linkedSources.create", user, {
      body: { documentId: document.id, channelId: channel.channelId },
    });
    const body = await res.json();
    expect(res.status).toEqual(400);
    expect(body.message).toContain("Already linked on the collection");
  });

  it("clears an exclusion when re-adding an inherited channel", async () => {
    const { team, user, collection, document, channel } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      collectionId: collection.id,
      createdById: user.id,
      externalId: channel.channelId,
      name: channel.name,
    });
    await server.post("/api/linkedSources.delete", user, {
      body: { documentId: document.id, channelId: channel.channelId },
    });
    expect(
      await LinkedSource.count({
        where: { documentId: document.id, excluded: true },
      })
    ).toEqual(1);

    const res = await server.post("/api/linkedSources.create", user, {
      body: { documentId: document.id, channelId: channel.channelId },
    });
    expect(res.status).toEqual(200);
    expect(
      await LinkedSource.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("links a channel to a document", async () => {
    const { user, document, channel } = await setup();
    const res = await server.post("/api/linkedSources.create", user, {
      body: { documentId: document.id, channelId: channel.channelId },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data).toEqual([
      { channelId: channel.channelId, name: "general", source: "document" },
    ]);
  });
});

describe("#linkedSources.delete", () => {
  it("removes a collection link", async () => {
    const { team, user, collection } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      collectionId: collection.id,
      createdById: user.id,
      externalId: "C1",
    });
    const res = await server.post("/api/linkedSources.delete", user, {
      body: { collectionId: collection.id, channelId: "C1" },
    });
    expect(res.status).toEqual(200);
    expect(
      await LinkedSource.count({ where: { collectionId: collection.id } })
    ).toEqual(0);
  });

  it("excludes an inherited channel on a document", async () => {
    const { team, user, collection, document } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      collectionId: collection.id,
      createdById: user.id,
      externalId: "C1",
      name: "eng",
    });
    const res = await server.post("/api/linkedSources.delete", user, {
      body: { documentId: document.id, channelId: "C1" },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data).toEqual([]);
    const row = await LinkedSource.findOne({
      where: { documentId: document.id },
    });
    expect(row?.excluded).toEqual(true);
    expect(row?.name).toEqual("eng");
  });

  it("excludes an inherited channel the document also links itself", async () => {
    const { team, user, collection, document } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      documentId: document.id,
      createdById: user.id,
      externalId: "C1",
      name: "eng",
    });
    await buildLinkedSource({
      teamId: team.id,
      collectionId: collection.id,
      createdById: user.id,
      externalId: "C1",
      name: "eng",
    });
    const res = await server.post("/api/linkedSources.delete", user, {
      body: { documentId: document.id, channelId: "C1" },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data).toEqual([]);
    const list = await server.post("/api/linkedSources.list", user, {
      body: { documentId: document.id },
    });
    expect((await list.json()).data).toEqual([]);
  });

  it("removes a document's own link", async () => {
    const { team, user, document } = await setup();
    await buildLinkedSource({
      teamId: team.id,
      documentId: document.id,
      createdById: user.id,
      externalId: "C1",
    });
    await server.post("/api/linkedSources.delete", user, {
      body: { documentId: document.id, channelId: "C1" },
    });
    expect(
      await LinkedSource.count({ where: { documentId: document.id } })
    ).toEqual(0);
  });

  it("requires update permission", async () => {
    const { team, collection } = await setup();
    const viewer = await buildViewer({ teamId: team.id });
    const res = await server.post("/api/linkedSources.delete", viewer, {
      body: { collectionId: collection.id, channelId: "C1" },
    });
    expect(res.status).toEqual(403);
  });
});

describe("#slackChannels.list", () => {
  it("filters by case-insensitive prefix and sorts by name", async () => {
    const { team, user } = await setup();
    await buildSlackChannel({ teamId: team.id, name: "eng-b" });
    await buildSlackChannel({ teamId: team.id, name: "ENG-a" });
    await buildSlackChannel({ teamId: team.id, name: "ops" });
    const res = await server.post("/api/slackChannels.list", user, {
      body: { query: "eng" },
    });
    const body = await res.json();
    expect(res.status).toEqual(200);
    expect(body.data.map((c: { name: string }) => c.name)).toEqual([
      "ENG-a",
      "eng-b",
    ]);
  });

  it("treats wildcard characters in the query literally", async () => {
    const { team, user } = await setup();
    await buildSlackChannel({ teamId: team.id, name: "a_b" });
    await buildSlackChannel({ teamId: team.id, name: "axb" });
    const res = await server.post("/api/slackChannels.list", user, {
      body: { query: "a_" },
    });
    const body = await res.json();
    expect(body.data.map((c: { name: string }) => c.name)).toEqual(["a_b"]);
  });

  it("returns at most 50 channels", async () => {
    const team = await buildTeam();
    const user = await buildUser({ teamId: team.id });
    for (let i = 0; i < 55; i++) {
      await buildSlackChannel({
        teamId: team.id,
        channelId: `CX${i}`,
        name: `c${String(i).padStart(2, "0")}`,
      });
    }
    const res = await server.post("/api/slackChannels.list", user, {
      body: {},
    });
    const body = await res.json();
    expect(body.data.length).toEqual(50);
  });

  it("rejects guests", async () => {
    const { team } = await setup();
    const guest = await buildGuestUser({ teamId: team.id });
    const res = await server.post("/api/slackChannels.list", guest, {
      body: {},
    });
    expect(res.status).toEqual(403);
  });
});
