import { CollectionPermission, DocumentPermission } from "@shared/types";
import {
  ChangeRequest,
  ChangeRequestComment,
  Document,
  Event,
  UserMembership,
} from "@server/models";
import {
  buildApiKey,
  buildChangeRequest,
  buildChangeRequestComment,
  buildCollection,
  buildDocument,
  buildDraftDocument,
  buildGuestUser,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { sequelize } from "@server/storage/database";
import { getTestServer } from "@server/test/support";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { ChangeRequestService } from "../ChangeRequestService";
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
  id: string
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

  it("update after submit returns 400 and leaves the content unchanged", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "Reword" },
    });
    await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });

    const res = await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, title: "Sneaky", content: document.content },
    });

    expect(res.status).toEqual(400);
    const stored = await ChangeRequest.findByPk(draft.id, {
      rejectOnEmpty: true,
    });
    expect(stored.status).toEqual(ChangeRequestStatus.Open);
    expect(stored.title).toEqual(document.title);
    expect(stored.content).toEqual(changedContent);
  });

  it("an autosave that loaded the Draft before it was submitted cannot change it", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "Reword" },
    });
    // The autosave read the request while it was still a Draft.
    const stale = await ChangeRequest.findByPk(draft.id, {
      rejectOnEmpty: true,
    });
    await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });

    await expect(
      sequelize.transaction((transaction) =>
        ChangeRequestService.updateDraft(
          stale,
          user,
          { title: "Sneaky" },
          { actorId: user.id, teamId: team.id, transaction }
        )
      )
    ).rejects.toThrow("Only a Draft can be changed");

    const stored = await ChangeRequest.findByPk(draft.id, {
      rejectOnEmpty: true,
    });
    expect(stored.status).toEqual(ChangeRequestStatus.Open);
    expect(stored.title).toEqual(document.title);
  });

  it("update on an ineligible document returns 404", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await document.update({ archivedAt: new Date() });

    const res = await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, summary: "Still mine" },
    });

    expect(res.status).toEqual(404);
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

describe("#changeRequests.submit with no stored content", () => {
  it("a Draft of a document without stored content can be submitted", async () => {
    const { team, document } = await setup();
    await Document.update(
      { content: null },
      { where: { id: document.id }, hooks: false }
    );
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    expect(draft.baseContent).toBeTruthy();
    const stored = await Document.findByPk(document.id, {
      rejectOnEmpty: true,
    });
    const request = await ChangeRequest.findByPk(draft.id, {
      rejectOnEmpty: true,
    });
    expect(request.baseHash).toEqual(VerificationRules.contentHash(stored));

    // Unchanged is still unchanged.
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, summary: "Reword" },
    });
    const unchanged = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    expect(unchanged.status).toEqual(400);

    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent },
    });
    const res = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    expect(res.status).toEqual(200);
  });
});

describe("#changeRequests.submit twice", () => {
  it("submit twice emits changeRequests.create once", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "Reword" },
    });

    const first = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    const second = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });

    expect(first.status).toEqual(200);
    expect(second.status).toEqual(400);
    const count = await Event.count({
      where: { name: "changeRequests.create", modelId: draft.id },
    });
    expect(count).toEqual(1);
  });
});

/** Builds a submitted request by a fresh author on the document. */
async function buildSubmitted(
  team: { id: string },
  documentId: string,
  overrides: Partial<ChangeRequest> = {}
) {
  const author = await buildUser({ teamId: team.id });
  const request = await buildChangeRequest({
    teamId: team.id,
    documentId,
    authorUserId: author.id,
    status: ChangeRequestStatus.Open,
    summary: "Reword",
    content: changedContent,
    submittedAt: new Date(),
    statusChangedAt: new Date(),
    ...overrides,
  });
  return { author, request };
}

describe("#changeRequests.withdraw", () => {
  it("withdraw of an unsubmitted Draft deletes it", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);

    const res = await server.post("/api/changeRequests.withdraw", user, {
      body: { id: draft.id },
    });

    expect(res.status).toEqual(200);
    expect((await res.json()).success).toBe(true);
    expect(await ChangeRequest.findByPk(draft.id)).toBeNull();
  });

  it("withdraw of an Open request sets withdrawn and emits changeRequests.withdraw", async () => {
    const { team, document } = await setup();
    const { author, request } = await buildSubmitted(team, document.id);

    const res = await server.post("/api/changeRequests.withdraw", author, {
      body: { id: request.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(ChangeRequestStatus.Withdrawn);
    expect(body.data.statusChangedAt).toBeTruthy();
    const event = await Event.findOne({
      where: { name: "changeRequests.withdraw", modelId: request.id },
    });
    expect(event?.documentId).toEqual(document.id);
  });

  it("withdraw by someone else returns 403", async () => {
    const { team, document } = await setup();
    const { request } = await buildSubmitted(team, document.id);
    const other = await buildUser({ teamId: team.id });

    const res = await server.post("/api/changeRequests.withdraw", other, {
      body: { id: request.id },
    });

    expect(res.status).toEqual(403);
  });

  it("withdraw of an accepted request returns 400", async () => {
    const { team, document } = await setup();
    const { author, request } = await buildSubmitted(team, document.id, {
      status: ChangeRequestStatus.Accepted,
    });

    const res = await server.post("/api/changeRequests.withdraw", author, {
      body: { id: request.id },
    });

    expect(res.status).toEqual(400);
  });
});

describe("#changeRequests.rebase", () => {
  it("rebase keeps the earlier proposal and resets the base to the current document", async () => {
    const { team, document } = await setup();
    const { author, request } = await buildSubmitted(team, document.id, {
      status: ChangeRequestStatus.NeedsRebase,
    });
    const oldBaseContent = request.baseContent;
    await document.update({ title: "Moved on" });
    await document.reload();

    const res = await server.post("/api/changeRequests.rebase", author, {
      body: { id: request.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(ChangeRequestStatus.Draft);
    expect(body.data.previousProposal.content).toEqual(changedContent);
    expect(body.data.previousProposal.baseContent).toEqual(oldBaseContent);
    expect(body.data.previousProposal.baseTitle).toEqual(request.baseTitle);
    expect(body.data.title).toEqual("Moved on");
    expect(body.data.baseTitle).toEqual("Moved on");
    expect(body.data.submittedAt).toBeTruthy();
    const stored = await ChangeRequest.findByPk(request.id, {
      rejectOnEmpty: true,
    });
    expect(stored.baseHash).toEqual(
      VerificationRules.hashOf(document.title, document.content)
    );
    expect(stored.content).toEqual(document.content);
  });

  it("rebase of an Open request returns 400", async () => {
    const { team, document } = await setup();
    const { author, request } = await buildSubmitted(team, document.id);

    const res = await server.post("/api/changeRequests.rebase", author, {
      body: { id: request.id },
    });

    expect(res.status).toEqual(400);
  });

  it("rebase of a Draft whose document changed lets the author update and submit", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);
    expect(draft.abilities.rebase).toBe(false);
    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent, summary: "Reword" },
    });
    await document.update({ title: "Edited by someone else" });

    const blocked = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    expect(blocked.status).toEqual(409);
    const info = await server.post("/api/changeRequests.info", user, {
      body: { id: draft.id },
    });
    expect((await info.json()).data.abilities.rebase).toBe(true);

    const rebase = await server.post("/api/changeRequests.rebase", user, {
      body: { id: draft.id },
    });
    const rebased = await rebase.json();
    expect(rebase.status).toEqual(200);
    expect(rebased.data.status).toEqual(ChangeRequestStatus.Draft);
    expect(rebased.data.baseTitle).toEqual("Edited by someone else");
    expect(rebased.data.previousProposal.content).toEqual(changedContent);
    expect(rebased.data.submittedAt).toBeNull();
    expect(rebased.data.abilities.rebase).toBe(false);

    await server.post("/api/changeRequests.update", user, {
      body: { id: draft.id, content: changedContent },
    });
    const res = await server.post("/api/changeRequests.submit", user, {
      body: { id: draft.id },
    });
    expect(res.status).toEqual(200);
    expect((await res.json()).data.status).toEqual(ChangeRequestStatus.Open);
  });

  it("rebase of someone else's Draft returns 404", async () => {
    const { team, document } = await setup();
    const user = await buildUser({ teamId: team.id });
    const other = await buildUser({ teamId: team.id });
    const draft = await createDraft(user, document.id);

    const res = await server.post("/api/changeRequests.rebase", other, {
      body: { id: draft.id },
    });

    expect(res.status).toEqual(404);
  });

  it("rebase then submit reopens the request", async () => {
    const { team, document } = await setup();
    const { author, request } = await buildSubmitted(team, document.id, {
      status: ChangeRequestStatus.NeedsRebase,
    });
    await server.post("/api/changeRequests.rebase", author, {
      body: { id: request.id },
    });
    await server.post("/api/changeRequests.update", author, {
      body: { id: request.id, content: changedContent },
    });

    const res = await server.post("/api/changeRequests.submit", author, {
      body: { id: request.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(ChangeRequestStatus.Open);
    expect(body.data.previousProposal).toBeNull();
  });
});

describe("#changeRequests.comment", () => {
  it("comment works on open and rejected requests and is refused on Drafts", async () => {
    const { team, document } = await setup();
    const reader = await buildUser({ teamId: team.id });
    const open = (await buildSubmitted(team, document.id)).request;
    const rejected = (
      await buildSubmitted(team, document.id, {
        status: ChangeRequestStatus.Rejected,
      })
    ).request;
    const draft = await createDraft(reader, document.id);

    for (const request of [open, rejected]) {
      const res = await server.post("/api/changeRequests.comment", reader, {
        body: { id: request.id, text: "  Looks good  " },
      });
      const body = await res.json();
      expect(res.status).toEqual(200);
      expect(body.data.text).toEqual("Looks good");
      expect(body.data.user).toEqual({ id: reader.id, name: reader.name });
      const event = await Event.findOne({
        where: { name: "changeRequests.comment", modelId: request.id },
      });
      expect(event?.data?.commentId).toEqual(body.data.id);
    }

    const refused = await server.post("/api/changeRequests.comment", reader, {
      body: { id: draft.id, text: "Hi" },
    });
    expect(refused.status).toEqual(400);

    const blank = await server.post("/api/changeRequests.comment", reader, {
      body: { id: open.id, text: "   " },
    });
    expect(blank.status).toEqual(400);
  });
});

describe("#changeRequests.comment under lock", () => {
  it("a comment on a request that went back to Draft is refused", async () => {
    const { team, document } = await setup();
    const reader = await buildUser({ teamId: team.id });
    const { author, request } = await buildSubmitted(team, document.id, {
      status: ChangeRequestStatus.NeedsRebase,
    });
    // The commenter read the request before its author started updating it.
    const stale = await ChangeRequest.findByPk(request.id, {
      rejectOnEmpty: true,
    });
    await server.post("/api/changeRequests.rebase", author, {
      body: { id: request.id },
    });

    await expect(
      sequelize.transaction((transaction) =>
        ChangeRequestService.comment(stale, reader, "Hi", {
          actorId: reader.id,
          teamId: team.id,
          transaction,
        })
      )
    ).rejects.toThrow("A Draft cannot be commented on");
    expect(
      await ChangeRequestComment.count({
        where: { changeRequestId: request.id },
      })
    ).toEqual(0);
  });
});

describe("#changeRequests.comments", () => {
  it("comments lists oldest first and returns 404 to a non-reader", async () => {
    const { team, document } = await setup();
    const reader = await buildUser({ teamId: team.id });
    const outsider = await buildUser();
    const { request } = await buildSubmitted(team, document.id);
    const now = Date.now();
    const newer = await buildChangeRequestComment({
      changeRequestId: request.id,
      teamId: team.id,
      createdAt: new Date(now),
    });
    const older = await buildChangeRequestComment({
      changeRequestId: request.id,
      teamId: team.id,
      createdAt: new Date(now - 5000),
    });

    const res = await server.post("/api/changeRequests.comments", reader, {
      body: { id: request.id },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.map((c: { id: string }) => c.id)).toEqual([
      older.id,
      newer.id,
    ]);
    expect(body.pagination.total).toEqual(2);

    const hidden = await server.post("/api/changeRequests.comments", outsider, {
      body: { id: request.id },
    });
    expect(hidden.status).toEqual(404);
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
    VerificationRules.contentHash(document)
  );
});

describe("service-authored requests and guests", () => {
  async function build() {
    const { team, creator, document } = await setup();
    const guest = await buildGuestUser({ teamId: team.id });
    await UserMembership.create({
      userId: guest.id,
      documentId: document.id,
      createdById: creator.id,
      permission: DocumentPermission.Read,
    });
    const member = await buildUser({ teamId: team.id });
    const agent = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: null,
      authorServiceName: "Maintenance Agent",
      createdById: creator.id,
      status: ChangeRequestStatus.Open,
      submittedAt: new Date(),
    });
    return { team, creator, document, guest, member, agent };
  }

  it("hides an agent request from a guest and shows it to a member", async () => {
    const { document, guest, member, agent } = await build();

    for (const [user, status] of [
      [guest, 404],
      [member, 200],
    ] as const) {
      const info = await server.post("/api/changeRequests.info", user, {
        body: { id: agent.id },
      });
      expect(info.status).toEqual(status);
      const comment = await server.post("/api/changeRequests.comment", user, {
        body: { id: agent.id, text: "Hello" },
      });
      expect(comment.status).toEqual(status);
      const list = await server.post("/api/changeRequests.list", user, {
        body: { documentId: document.id },
      });
      const body = await list.json();
      expect(list.status).toEqual(200);
      expect(body.data).toHaveLength(status === 200 ? 1 : 0);
      expect(body.pagination.total).toEqual(status === 200 ? 1 : 0);
    }
  });

  it("keeps a guest's own request visible to the guest", async () => {
    const { team, document, guest } = await build();
    const own = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      authorUserId: guest.id,
      createdById: guest.id,
      status: ChangeRequestStatus.Open,
      submittedAt: new Date(),
    });

    const info = await server.post("/api/changeRequests.info", guest, {
      body: { id: own.id },
    });
    const list = await server.post("/api/changeRequests.list", guest, {
      body: { documentId: document.id },
    });

    expect(info.status).toEqual(200);
    expect((await list.json()).data.map((r: { id: string }) => r.id)).toEqual([
      own.id,
    ]);
  });
});
