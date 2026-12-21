import { CollectionPermission } from "@shared/types";
import { Document } from "@server/models";
import {
  buildCollection,
  buildDocument,
  buildDocumentVerification,
  buildDraftDocument,
  buildTeam,
  buildTemplate,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { VerificationStatus } from "../../shared/types";

const server = getTestServer();

async function setup() {
  const team = await buildTeam();
  const user = await buildUser({ teamId: team.id });
  const collection = await buildCollection({
    teamId: team.id,
    userId: user.id,
    permission: CollectionPermission.ReadWrite,
  });
  const doc = (overrides: Record<string, unknown> = {}) =>
    buildDocument({
      teamId: team.id,
      userId: user.id,
      collectionId: collection.id,
      ...overrides,
    });
  const verify = (documentId: string, status = VerificationStatus.Verified) =>
    buildDocumentVerification({ teamId: team.id, documentId, status });
  return { team, user, collection, doc, verify };
}

describe("#verifications.coverage", () => {
  it("counts verified pages in a collection", async () => {
    const { user, collection, doc, verify } = await setup();
    const a = await doc();
    const b = await doc();
    const c = await doc();
    await verify(a.id);
    await verify(b.id);

    const res = await server.post("/api/verifications.coverage", user, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.verified).toEqual(2);
    expect(body.data.total).toEqual(3);
    expect(body.data.notVerifiedCount).toEqual(1);
    expect(body.data.notVerified[0]).toEqual({
      id: c.id,
      title: c.title,
      url: c.url,
      status: "unverified",
    });
  });

  it("counts the whole subtree below a document", async () => {
    const { user, doc, verify } = await setup();
    const p = await doc();
    const c = await doc({ parentDocumentId: p.id });
    const g = await doc({ parentDocumentId: c.id });
    await doc();
    await verify(g.id);

    const res = await server.post("/api/verifications.coverage", user, {
      body: { documentId: p.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.total).toEqual(2);
    expect(body.data.verified).toEqual(1);
    expect(body.data.notVerified.map((i: { id: string }) => i.id)).toEqual([
      c.id,
    ]);
  });

  it("ignores drafts, templates and archived pages", async () => {
    const { team, user, collection, doc } = await setup();
    const p = await doc();
    const kept = await doc({ parentDocumentId: p.id });
    const archived = await doc({ parentDocumentId: p.id });
    await buildDraftDocument({
      teamId: team.id,
      userId: user.id,
      collectionId: collection.id,
      parentDocumentId: p.id,
    });
    await buildTemplate({
      teamId: team.id,
      userId: user.id,
      collectionId: collection.id,
    });
    // Archive without hooks so the stored tree still lists the page.
    await Document.update({ archivedAt: new Date() }, {
      where: { id: archived.id },
      hooks: false,
    } as never);

    const res = await server.post("/api/verifications.coverage", user, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.total).toEqual(2);
    expect(body.data.notVerified.map((i: { id: string }) => i.id)).toEqual([
      p.id,
      kept.id,
    ]);
  });

  it("returns zero for a personal collection", async () => {
    const { team, user } = await setup();
    const personal = await buildCollection({
      teamId: team.id,
      userId: user.id,
      ownerId: user.id,
      permission: null,
    });
    await buildDocument({
      teamId: team.id,
      userId: user.id,
      collectionId: personal.id,
    });

    const res = await server.post("/api/verifications.coverage", user, {
      body: { collectionId: personal.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.total).toEqual(0);
    expect(body.data.notVerified).toEqual([]);
  });

  it("caps the not-verified list at 20", async () => {
    const { user, collection, doc } = await setup();
    for (let i = 0; i < 22; i++) {
      await doc();
    }

    const res = await server.post("/api/verifications.coverage", user, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.notVerified.length).toEqual(20);
    expect(body.data.notVerifiedCount).toEqual(22);
    expect(body.data.total).toEqual(22);
  });

  it("outdated counts as not verified", async () => {
    const { user, collection, doc, verify } = await setup();
    const a = await doc();
    await verify(a.id, VerificationStatus.Outdated);

    const res = await server.post("/api/verifications.coverage", user, {
      body: { collectionId: collection.id },
    });
    const body = await res.json();

    expect(body.data.verified).toEqual(0);
    expect(body.data.notVerified[0].status).toEqual("outdated");
  });

  it("refuses a user who cannot read the collection", async () => {
    const { team, user } = await setup();
    const priv = await buildCollection({
      teamId: team.id,
      userId: user.id,
      permission: null,
    });
    const other = await buildUser({ teamId: team.id });

    const res = await server.post("/api/verifications.coverage", other, {
      body: { collectionId: priv.id },
    });

    expect(res.status).toEqual(403);
  });

  it("requires exactly one of collectionId or documentId", async () => {
    const { user, collection, doc } = await setup();
    const a = await doc();

    const both = await server.post("/api/verifications.coverage", user, {
      body: { collectionId: collection.id, documentId: a.id },
    });
    const neither = await server.post("/api/verifications.coverage", user, {
      body: {},
    });

    expect(both.status).toEqual(400);
    expect(neither.status).toEqual(400);
  });
});
