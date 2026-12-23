import { CollectionPermission } from "@shared/types";
import { UserMembership } from "@server/models";
import {
  buildCollection,
  buildDocument,
  buildGuestUser,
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
  return { team, user, collection, document };
}

describe("#maintenanceModes.info", () => {
  it("defaults to manual", async () => {
    const { user, document } = await setup();
    const res = await server.post("/api/maintenanceModes.info", user, {
      body: { documentId: document.id },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data).toEqual({
      mode: null,
      collectionMode: null,
      effective: "manual",
    });
  });

  it("requires exactly one of collectionId and documentId", async () => {
    const { user, collection, document } = await setup();
    const both = await server.post("/api/maintenanceModes.info", user, {
      body: { collectionId: collection.id, documentId: document.id },
    });
    const none = await server.post("/api/maintenanceModes.info", user, {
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
    for (const body of [
      { documentId: document.id },
      { collectionId: collection.id },
    ]) {
      const res = await server.post("/api/maintenanceModes.info", guest, {
        body,
      });
      expect(res.status).toEqual(403);
    }
  });

  it("returns 404 for a document in another team", async () => {
    const { user } = await setup();
    const other = await setup();
    const res = await server.post("/api/maintenanceModes.info", user, {
      body: { documentId: other.document.id },
    });
    expect(res.status).toEqual(404);
  });
});

describe("#maintenanceModes.set", () => {
  it("round-trips for a document", async () => {
    const { user, document } = await setup();
    const res = await server.post("/api/maintenanceModes.set", user, {
      body: { documentId: document.id, mode: "self_maintained" },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data).toEqual({
      mode: "self_maintained",
      collectionMode: null,
      effective: "self_maintained",
    });
    const info = await server.post("/api/maintenanceModes.info", user, {
      body: { documentId: document.id },
    });
    expect((await info.json()).data.mode).toEqual("self_maintained");
  });

  it("round-trips for a collection and updates in place", async () => {
    const { user, collection } = await setup();
    await server.post("/api/maintenanceModes.set", user, {
      body: { collectionId: collection.id, mode: "self_maintained" },
    });
    const res = await server.post("/api/maintenanceModes.set", user, {
      body: { collectionId: collection.id, mode: "manual" },
    });
    expect((await res.json()).data).toEqual({
      mode: "manual",
      collectionMode: "manual",
      effective: "manual",
    });
    const info = await server.post("/api/maintenanceModes.info", user, {
      body: { collectionId: collection.id },
    });
    expect((await info.json()).data.mode).toEqual("manual");
  });

  it("follows the collection when a document's mode is null", async () => {
    const { user, collection, document } = await setup();
    await server.post("/api/maintenanceModes.set", user, {
      body: { collectionId: collection.id, mode: "self_maintained" },
    });
    await server.post("/api/maintenanceModes.set", user, {
      body: { documentId: document.id, mode: "manual" },
    });
    const res = await server.post("/api/maintenanceModes.set", user, {
      body: { documentId: document.id, mode: null },
    });
    expect((await res.json()).data).toEqual({
      mode: null,
      collectionMode: "self_maintained",
      effective: "self_maintained",
    });
  });

  it("rejects a null mode for a collection", async () => {
    const { user, collection } = await setup();
    const res = await server.post("/api/maintenanceModes.set", user, {
      body: { collectionId: collection.id, mode: null },
    });
    expect(res.status).toEqual(400);
  });

  it("rejects an unknown mode", async () => {
    const { user, document } = await setup();
    const res = await server.post("/api/maintenanceModes.set", user, {
      body: { documentId: document.id, mode: "auto" },
    });
    expect(res.status).toEqual(400);
  });

  it("rejects guests", async () => {
    const { team, document } = await setup();
    const guest = await buildGuestUser({ teamId: team.id });
    const res = await server.post("/api/maintenanceModes.set", guest, {
      body: { documentId: document.id, mode: "manual" },
    });
    expect(res.status).toEqual(403);
  });

  it("requires update permission", async () => {
    const { team, collection, document } = await setup();
    const viewer = await buildViewer({ teamId: team.id });
    for (const body of [
      { collectionId: collection.id, mode: "manual" },
      { documentId: document.id, mode: "manual" },
    ]) {
      const res = await server.post("/api/maintenanceModes.set", viewer, {
        body,
      });
      expect(res.status).toEqual(403);
    }
  });

  it("returns 404 for a document in another team", async () => {
    const { user } = await setup();
    const other = await setup();
    const res = await server.post("/api/maintenanceModes.set", user, {
      body: { documentId: other.document.id, mode: "manual" },
    });
    expect(res.status).toEqual(404);
  });
});
