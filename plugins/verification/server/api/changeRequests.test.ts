import { CollectionPermission } from "@shared/types";
import { Event, UserMembership } from "@server/models";
import {
  buildApiKey,
  buildChangeRequest,
  buildCollection,
  buildDocument,
  buildDraftDocument,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { VerificationRules } from "../VerificationRules";

const server = getTestServer();

const changedContent = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "A new line" }] },
  ],
};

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

/** Creates a Draft through the API and returns its id. */
async function createDraft(
  user: Awaited<ReturnType<typeof buildUser>>,
  id: string,
) {
  const res = await server.post("/api/changeRequests.create", user, {
    body: { documentId: id },
  });
  const body = await res.json();
  return body.data;
}

describe("#changeRequests.create", () => {
  it("makes a Draft whose base and proposal equal the document", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });

    const res = await server.post("/api/changeRequests.create", user, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(ChangeRequestStatus.Draft);
    expect(body.data.title).toEqual(document.title);
    expect(body.data.baseTitle).toEqual(document.title);
    expect(body.data.content).toEqual(document.content);
    expect(body.data.baseContent).toEqual(document.content);
    expect(body.data.author).toEqual({
      type: "user",
      id: user.id,
      name: user.name,
    });
    expect(body.data.documentUrl).toEqual(document.url);
    expect(body.data.abilities.edit).toBe(true);
    expect(body.data.abilities.submit).toBe(true);
  });

  it("is refused with an API key", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const apiKey = await buildApiKey({ userId: user.id });

    const res = await server.post("/api/changeRequests.create", {
      headers: { authorization: `Bearer ${apiKey.value}` },
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
  });

  it("returns 403 for a user who cannot read the document", async () => {
    const { document } = await setup();
    const outsider = await buildUser();

    const res = await server.post("/api/changeRequests.create", outsider, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(403);
  });

  it("returns 400 for an ineligible document", async () => {
    const { team, creator, collection } = await setup();
    const archived = await buildDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: collection.id,
      archivedAt: new Date(),
    });
    const unpublished = await buildDraftDocument({
      teamId: team.id,
      userId: creator.id,
      collectionId: collection.id,
    });

    for (const document of [archived, unpublished]) {
      const res = await server.post("/api/changeRequests.create", creator, {
        body: { documentId: document.id },
      });
      expect(res.status).toEqual(400);
    }
  });
});

describe("#changeRequests.update", () => {
  it("saves title, content and summary for the author", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);

    const res = await server.post("/api/changeRequests.update", user, {
      body: {
        id: draft.id,
        title: "A better title",
        content: changedContent,
        summary: "  Fix the wording  ",
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.title).toEqual("A better title");
    expect(body.data.content).toEqual(changedContent);
    expect(body.data.summary).toEqual("Fix the wording");
    expect(body.data.baseTitle).toEqual(document.title);
  });

  it("returns 404 for someone else's Draft, 403 for their open request and 400 once submitted", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const other = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);

    // Someone else's Draft is invisible to them.
    const hidden = await server.post("/api/changeRequests.update", other, {
      body: { id: draft.id, summary: "Mine now" },
    });
    expect(hidden.status).toEqual(404);

    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "Done" },
    });
    const submit = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    expect(submit.status).toEqual(200);

    const forbidden = await server.post("/api/changeRequests.update", other, {
      body: { id: draft.id, summary: "Mine now" },
    });
    expect(forbidden.status).toEqual(403);

    const res = await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, summary: "Too late" },
    });
    expect(res.status).toEqual(400);
  });

  it("rejects invalid content", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);

    const res = await server.post("/api/changeRequests.update", user, {
      body: {
        id: draft.id,
        content: { type: "doc", content: [{ type: "nope" }] },
      },
    });

    expect(res.status).toEqual(400);
  });
});

describe("#changeRequests.submit", () => {
  it("opens the request and emits changeRequests.create", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "Reword" },
    });

    const res = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(ChangeRequestStatus.Open);
    expect(body.data.submittedAt).toBeTruthy();
    expect(body.data.statusChangedAt).toBeTruthy();
    expect(body.data.previousProposal).toBeNull();
    const event = await Event.findOne({
      where: { name: "changeRequests.create", modelId: draft.id },
    });
    expect(event?.documentId).toEqual(document.id);
    expect(event?.data?.status).toEqual(ChangeRequestStatus.Open);
  });

  it("returns 400 without a summary", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "   " },
    });

    const res = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });

    expect(res.status).toEqual(400);
  });

  it('returns 400 "Your proposal makes no changes" when unchanged', async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, summary: "Nothing really" },
    });

    const res = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(400);
    expect(body.message).toEqual("Your proposal makes no changes");
  });

  it("returns 409 when the document changed after the draft was opened", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "Reword" },
    });
    await document.update({ title: "Edited by someone else" });

    const res = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(409);
    expect(body.message).toEqual("The document changed while you were writing");
  });
});

describe("#changeRequests.info", () => {
  it("returns 404 for another user's Draft", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const other = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);

    const res = await server.post("/api/changeRequests.info", other, {
      body: { id: draft.id },
    });

    expect(res.status).toEqual(404);
  });

  it("returns 404 after the author loses read access", async () => {
    const { team, document, collection } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await UserMembership.destroy({
      where: { userId: user.id, collectionId: collection.id },
    });
    await collection.update({ permission: null });

    const res = await server.post("/api/changeRequests.info", user, {
      body: { id: draft.id },
    });

    expect(res.status).toEqual(404);
  });

  it("returns 404 when the document is archived", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await document.update({ archivedAt: new Date() });

    const res = await server.post("/api/changeRequests.info", user, {
      body: { id: draft.id },
    });

    expect(res.status).toEqual(404);
  });

  it("returns the request to any reader once submitted", async () => {
    const { team, document } = await setup();
    const reader = await buildUser({ teamId: team.id });
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      status: ChangeRequestStatus.Open,
      summary: "Hello",
      submittedAt: new Date(),
      statusChangedAt: new Date(),
    });

    const res = await server.post("/api/changeRequests.info", reader, {
      body: { id: request.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.id).toEqual(request.id);
    expect(body.data.abilities).toEqual({
      edit: false,
      submit: false,
      withdraw: false,
      rebase: false,
      accept: false,
      reject: false,
      comment: true,
    });
  });
});

describe("#changeRequests.list", () => {
  it("shows history to any reader but hides others' Drafts", async () => {
    const { team, document } = await setup();
    const reader = await buildUser({ teamId: team.id });
    const author = await buildUser({ teamId: team.id });
    const now = Date.now();
    const base = { teamId: team.id, documentId: document.id };
    const rejected = await buildChangeRequest({
      ...base,
      status: ChangeRequestStatus.Rejected,
      submittedAt: new Date(now - 4000),
      statusChangedAt: new Date(now - 1000),
    });
    const withdrawn = await buildChangeRequest({
      ...base,
      status: ChangeRequestStatus.Withdrawn,
      submittedAt: new Date(now - 4000),
      statusChangedAt: new Date(now - 2000),
    });
    const open = await buildChangeRequest({
      ...base,
      status: ChangeRequestStatus.Open,
      submittedAt: new Date(now - 9000),
      statusChangedAt: new Date(now - 9000),
    });
    await buildChangeRequest({
      ...base,
      authorUserId: author.id,
      status: ChangeRequestStatus.Draft,
    });

    const res = await server.post("/api/changeRequests.list", reader, {
      body: { documentId: document.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.map((r: { id: string }) => r.id)).toEqual([
      open.id,
      rejected.id,
      withdrawn.id,
    ]);
    expect(body.data[0].content).toBeUndefined();

    const own = await server.post("/api/changeRequests.list", author, {
      body: { documentId: document.id },
    });
    expect((await own.json()).data).toHaveLength(4);

    const filtered = await server.post("/api/changeRequests.list", reader, {
      body: { documentId: document.id, statuses: ["rejected"] },
    });
    expect((await filtered.json()).data).toHaveLength(1);
  });

  it("returns nothing for an ineligible document", async () => {
    const { team, document } = await setup();
    const reader = await buildUser({ teamId: team.id });
    await buildChangeRequest({ teamId: team.id, documentId: document.id });
    await document.update({ archivedAt: new Date() });

    const res = await server.post("/api/changeRequests.list", reader, {
      body: { documentId: document.id },
    });

    expect(res.status).toEqual(200);
    expect((await res.json()).data).toEqual([]);
  });
});

// Keeps the hash helper referenced so a drift in its signature fails here.
it("hashOf matches contentHash for the stored document", async () => {
  const { document } = await setup();
  expect(VerificationRules.hashOf(document.title, document.content)).toEqual(
    VerificationRules.contentHash(document),
  );
});
