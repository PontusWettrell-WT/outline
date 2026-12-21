import { subDays } from "date-fns";
import { Node } from "prosemirror-model";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";
import { CollectionPermission } from "@shared/types";
import type { ProsemirrorData } from "@shared/types";
import { withTrailingNode } from "@shared/editor/lib/trailingNode";
import documentCollaborativeUpdater from "@server/commands/documentCollaborativeUpdater";
import { schema } from "@server/editor";
import {
  ChangeRequest,
  Document,
  DocumentVerification,
  Event,
  Revision,
} from "@server/models";
import type { User } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import {
  buildApiKey,
  buildChangeRequest,
  buildCollection,
  buildDocument,
  buildDocumentVerification,
  buildGroup,
  buildGroupUser,
  buildPersonalCollection,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import type { DocumentEvent } from "@server/types";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { OutdatedReasonKind, VerificationStatus } from "../../shared/types";
import { ChangeRequestService } from "../ChangeRequestService";
import { VerificationRules } from "../VerificationRules";
import { VerificationProcessor } from "../processors/VerificationProcessor";

const server = getTestServer();

/** A proposal whose last node needs a trailing paragraph in the editor. */
const proposedContent: ProsemirrorData = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "The " },
        { type: "text", text: "new", marks: [{ type: "strong" }] },
        { type: "text", text: " wording" },
      ],
    },
    {
      type: "bullet_list",
      content: [
        {
          type: "list_item",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "A new point" }],
            },
          ],
        },
      ],
    },
  ],
};

const proposedTitle = "A better title";

/** The proposal as the editor would hold it. */
function normalisedProposal() {
  return withTrailingNode(Node.fromJSON(schema, proposedContent));
}

/** Reads the document as stored, including its collaborative state. */
function reload(document: Document) {
  return Document.findByPk(document.id, {
    includeState: true,
    rejectOnEmpty: true,
  });
}

/** Reads the verification state of a document. */
function verificationOf(document: Document) {
  return DocumentVerification.findOne({
    where: { documentId: document.id },
    rejectOnEmpty: true,
  });
}

/** Gives a document collaborative state, as a live editing session would. */
async function giveState(document: Document) {
  const state = Buffer.from(DocumentHelper.toState(document));
  await document.update({ state }, { hooks: false });
}

/**
 * Builds a team with a shared read-write collection, a published document
 * owned by `owner`, and an Open request on it by `author`.
 *
 * @param options give the document collaborative state.
 * @returns the people, document, verification and request.
 */
async function setup(options: { withState?: boolean } = {}) {
  const team = await buildTeam();
  const creator = await buildUser({ teamId: team.id });
  const owner = await buildUser({ teamId: team.id });
  const author = await buildUser({ teamId: team.id });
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
  if (options.withState) {
    await giveState(document);
  }
  const verification = await buildDocumentVerification({
    teamId: team.id,
    documentId: document.id,
    ownerUserId: owner.id,
  });
  const request = await openRequest(document, { authorUserId: author.id });
  return {
    team,
    creator,
    owner,
    author,
    collection,
    document,
    verification,
    request,
  };
}

/** Builds an Open request proposing `proposedTitle` and `proposedContent`. */
function openRequest(document: Document, overrides: Partial<ChangeRequest>) {
  return buildChangeRequest({
    teamId: document.teamId,
    documentId: document.id,
    title: proposedTitle,
    content: proposedContent,
    summary: "Fix the wording",
    submittedAt: new Date(),
    statusChangedAt: new Date(),
    ...overrides,
  });
}

/** Marks a document Verified by `user` a while ago, hashed as stored. */
async function markVerified(
  verification: DocumentVerification,
  document: Document,
  user: User,
) {
  const stored = await reload(document);
  await verification.update({
    status: VerificationStatus.Verified,
    verifiedAt: subDays(new Date(), 10),
    verifiedById: user.id,
    verifiedHash: VerificationRules.contentHash(stored),
  });
}

/** The documents.update event as the queue hands it to processors. */
function asDocumentEvent(event: Event): DocumentEvent {
  return {
    name: "documents.update",
    documentId: event.documentId!,
    collectionId: event.collectionId!,
    teamId: event.teamId,
    actorId: event.actorId!,
    ip: event.ip,
    createdAt: event.createdAt.toISOString(),
  };
}

/** The proposal hash of a request as stored, what an owner would review. */
async function proposalHashOf(id: string) {
  const request = await ChangeRequest.findByPk(id, { rejectOnEmpty: true });
  return ChangeRequestService.proposalHashOf(request);
}

async function accept(user: User, id: string, proposalHash?: string) {
  return server.post("/api/changeRequests.accept", user, {
    body: { id, proposalHash: proposalHash ?? (await proposalHashOf(id)) },
  });
}

describe("#changeRequests.accept", () => {
  afterEach(() => vi.restoreAllMocks());

  it("accept applies title and content and creates one revision by the author", async () => {
    const { owner, author, document, request } = await setup();
    const revisionsBefore = await Revision.count({
      where: { documentId: document.id },
    });

    const res = await accept(owner, request.id);
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(ChangeRequestStatus.Accepted);

    const reloaded = await reload(document);
    expect(reloaded.title).toEqual(proposedTitle);
    expect(reloaded.content).toEqual(normalisedProposal().toJSON());
    expect(reloaded.text).toContain("A new point");
    expect(reloaded.lastModifiedById).toEqual(author.id);

    const revisions = await Revision.findAll({
      where: { documentId: document.id },
      order: [["createdAt", "DESC"]],
    });
    expect(revisions.length).toEqual(revisionsBefore + 1);
    expect(revisions[0].userId).toEqual(author.id);
    expect(revisions[0].title).toEqual(proposedTitle);

    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Accepted);
    expect(request.acceptedById).toEqual(owner.id);
    expect(request.statusChangedAt).not.toBeNull();
    const events = await Event.findAll({
      where: { name: "changeRequests.accept", modelId: request.id },
    });
    expect(events.length).toEqual(1);
    expect(events[0].actorId).toEqual(owner.id);
  });

  it("accept keeps a Verified document Verified, stamped by the acceptor", async () => {
    const { creator, team, owner, document, verification, request } =
      await setup();
    const backupMember = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    await buildGroupUser({
      teamId: team.id,
      groupId: group.id,
      userId: backupMember.id,
    });
    await verification.update({ backupGroupId: group.id });
    await markVerified(verification, document, creator);
    const before = await verificationOf(document);

    const res = await accept(backupMember, request.id);
    expect(res.status).toEqual(200);

    const after = await verificationOf(document);
    const reloaded = await reload(document);
    expect(after.status).toEqual(VerificationStatus.Verified);
    expect(after.verifiedById).toEqual(backupMember.id);
    expect(after.verifiedAt!.getTime()).toBeGreaterThan(
      before.verifiedAt!.getTime(),
    );
    expect(after.verifiedHash).toEqual(VerificationRules.contentHash(reloaded));
    expect(after.ownerUserId).toEqual(owner.id);
  });

  it("accept then VerificationProcessor on documents.update leaves it Verified", async () => {
    const { owner, document, verification, request } = await setup({
      withState: true,
    });
    await markVerified(verification, document, owner);

    const res = await accept(owner, request.id);
    expect(res.status).toEqual(200);

    const events = await Event.findAll({
      where: { name: "documents.update", documentId: document.id },
    });
    expect(events.length).toEqual(1);
    await new VerificationProcessor().perform(asDocumentEvent(events[0]));

    const after = await verificationOf(document);
    expect(after.status).toEqual(VerificationStatus.Verified);
    const unverified = await Event.count({
      where: { name: "documents.unverify", documentId: document.id },
    });
    expect(unverified).toEqual(0);
  });

  it("accept does not stamp Verified over a direct edit nobody verified", async () => {
    const { owner, author, document, verification } = await setup();
    await markVerified(verification, document, owner);
    const verified = await verificationOf(document);

    // A direct edit is saved, but the edit detector has not run yet.
    await document.update({ title: "Edited, never verified" });
    const request = await openRequest(await reload(document), {
      authorUserId: author.id,
    });

    const res = await accept(owner, request.id);
    expect(res.status).toEqual(200);

    const afterAccept = await verificationOf(document);
    expect(afterAccept.verifiedById).toEqual(verified.verifiedById);
    expect(afterAccept.verifiedHash).toEqual(verified.verifiedHash);
    expect(afterAccept.verifiedAt!.getTime()).toEqual(
      verified.verifiedAt!.getTime(),
    );

    await new VerificationProcessor().perform({
      name: "documents.update",
      documentId: document.id,
      collectionId: document.collectionId!,
      teamId: document.teamId,
      actorId: owner.id,
      ip: null,
      createdAt: new Date().toISOString(),
    });
    expect((await verificationOf(document)).status).toEqual(
      VerificationStatus.Unverified,
    );
  });

  it.each([
    ["with live state", true],
    ["without live state", false],
  ])(
    "accept then a collaborative save of the same state leaves it Verified (%s)",
    async (_label, withState) => {
      const { owner, document, verification, request } = await setup({
        withState,
      });
      await markVerified(verification, document, owner);

      const res = await accept(owner, request.id);
      expect(res.status).toEqual(200);
      const accepted = await reload(document);

      // The collaboration server loads the stored state, or derives it from
      // the content, and persists it when the editor disconnects.
      const ydoc = new Y.Doc();
      Y.applyUpdate(ydoc, DocumentHelper.toState(accepted));
      const scheduled = vi
        .spyOn(Event, "schedule")
        .mockImplementation(async () => undefined as never);

      await documentCollaborativeUpdater({
        documentId: document.id,
        stateGeneration: accepted.stateGeneration,
        ydoc,
        collaborators: { ids: [owner.id] },
        isLastConnection: true,
        clientVersion: null,
      });

      // The same state normalises to the stored content, so nothing is saved.
      expect(scheduled).not.toHaveBeenCalled();
      const persisted = await reload(document);
      expect(persisted.content).toEqual(accepted.content);
      expect(persisted.revisionCount).toEqual(accepted.revisionCount);

      // The edit detector also leaves it Verified when the debounced
      // multiplayer update event arrives.
      const multiplayerUpdate: DocumentEvent = {
        name: "documents.update",
        documentId: document.id,
        collectionId: document.collectionId!,
        teamId: document.teamId,
        actorId: owner.id,
        ip: null,
        createdAt: new Date().toISOString(),
        data: { done: true },
      };
      await new VerificationProcessor().perform(multiplayerUpdate);

      const after = await verificationOf(document);
      expect(after.status).toEqual(VerificationStatus.Verified);
      expect(after.verifiedHash).toEqual(
        VerificationRules.contentHash(persisted),
      );
    },
  );

  it("accept leaves an Unverified or Outdated document's status unchanged", async () => {
    const unverified = await setup();
    let res = await accept(unverified.owner, unverified.request.id);
    expect(res.status).toEqual(200);
    let after = await verificationOf(unverified.document);
    expect(after.status).toEqual(VerificationStatus.Unverified);
    expect(after.verifiedAt).toBeNull();
    expect(after.verifiedHash).toBeNull();

    const outdated = await setup();
    const outdatedAt = subDays(new Date(), 2);
    await outdated.verification.update({
      status: VerificationStatus.Outdated,
      verifiedAt: subDays(new Date(), 400),
      verifiedById: outdated.creator.id,
      verifiedHash: "old",
      outdatedAt,
      outdatedReasonKind: OutdatedReasonKind.Expired,
    });
    res = await accept(outdated.owner, outdated.request.id);
    expect(res.status).toEqual(200);
    after = await verificationOf(outdated.document);
    expect(after.status).toEqual(VerificationStatus.Outdated);
    expect(after.verifiedById).toEqual(outdated.creator.id);
    expect(after.verifiedHash).toEqual("old");
    expect(after.outdatedAt).toEqual(outdatedAt);
  });

  it("accept updates the live state", async () => {
    const { owner, document, request } = await setup({ withState: true });

    const res = await accept(owner, request.id);
    expect(res.status).toEqual(200);

    const reloaded = await reload(document);
    const expected = normalisedProposal();
    expect(DocumentHelper.toProsemirror(reloaded).eq(expected)).toBe(true);

    // The collaborative state, which live editors receive, matches too.
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, reloaded.state!);
    const live = Node.fromJSON(schema, yDocToProsemirrorJSON(ydoc, "default"));
    expect(live.eq(expected)).toBe(true);
  });

  it("accept of a service request attributes the revision to the acceptor", async () => {
    const { owner, document, request } = await setup();
    const service = await openRequest(document, {
      authorUserId: null,
      authorServiceName: "maintenance-agent",
      createdById: owner.id,
    });
    await request.update({ status: ChangeRequestStatus.Withdrawn });

    const res = await accept(owner, service.id);
    expect(res.status).toEqual(200);

    const reloaded = await reload(document);
    expect(reloaded.lastModifiedById).toEqual(owner.id);
    const revision = await Revision.findOne({
      where: { documentId: document.id },
      order: [["createdAt", "DESC"]],
      rejectOnEmpty: true,
    });
    expect(revision.userId).toEqual(owner.id);
  });

  it("accept moves the other Open requests to needs_rebase", async () => {
    const { team, owner, document, request } = await setup();
    const otherAuthor = await buildUser({ teamId: team.id });
    const other = await openRequest(document, {
      authorUserId: otherAuthor.id,
    });
    const draft = await openRequest(document, {
      authorUserId: otherAuthor.id,
      status: ChangeRequestStatus.Draft,
      submittedAt: null,
    });

    const res = await accept(owner, request.id);
    expect(res.status).toEqual(200);

    await other.reload();
    await draft.reload();
    expect(other.status).toEqual(ChangeRequestStatus.NeedsRebase);
    expect(draft.status).toEqual(ChangeRequestStatus.Draft);
    const events = await Event.findAll({
      where: { name: "changeRequests.needs_rebase", documentId: document.id },
    });
    expect(events.map((event) => event.modelId)).toEqual([other.id]);
  });

  it("accept returns 409 and marks needs_rebase when the document changed since submit", async () => {
    const { owner, document, verification, request } = await setup();
    await document.update({ title: "Edited meanwhile" });
    await markVerified(verification, document, owner);
    const changed = await reload(document);
    const revisionsBefore = await Revision.count({
      where: { documentId: document.id },
    });

    const res = await accept(owner, request.id);
    const body = await res.json();

    expect(res.status).toEqual(409);
    expect(body).toEqual({
      ok: false,
      error: "document_conflict",
      status: 409,
      message: "The document changed since you proposed this",
    });

    const reloaded = await reload(document);
    expect(reloaded.title).toEqual("Edited meanwhile");
    expect(reloaded.text).toEqual(changed.text);
    expect(reloaded.content).toEqual(changed.content);
    expect(
      await Revision.count({ where: { documentId: document.id } }),
    ).toEqual(revisionsBefore);

    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.NeedsRebase);
    const events = await Event.findAll({
      where: { name: "changeRequests.needs_rebase", modelId: request.id },
    });
    expect(events.length).toEqual(1);
    expect(
      await Event.count({
        where: { name: "changeRequests.accept", modelId: request.id },
      }),
    ).toEqual(0);

    const after = await verificationOf(document);
    expect(after.verifiedById).toEqual(owner.id);
    expect(after.verifiedHash).toEqual(VerificationRules.contentHash(changed));
  });

  it("accept is refused for the author who is also the owner (403)", async () => {
    const { owner, document } = await setup();
    const own = await openRequest(document, { authorUserId: owner.id });

    const res = await accept(owner, own.id);

    expect(res.status).toEqual(403);
    await own.reload();
    expect(own.status).toEqual(ChangeRequestStatus.Open);
  });

  it("accept is refused for a reader who is not an owner (403)", async () => {
    const { team, document, request } = await setup();
    const reader = await buildUser({ teamId: team.id });

    const res = await accept(reader, request.id);

    expect(res.status).toEqual(403);
    const reloaded = await reload(document);
    expect(reloaded.title).toEqual(document.title);
  });

  it("accept by a Backup Owner group member works", async () => {
    const { team, verification, request } = await setup();
    const member = await buildUser({ teamId: team.id });
    const group = await buildGroup({ teamId: team.id });
    await buildGroupUser({
      teamId: team.id,
      groupId: group.id,
      userId: member.id,
    });
    await verification.update({ backupGroupId: group.id });

    const res = await accept(member, request.id);

    expect(res.status).toEqual(200);
    await request.reload();
    expect(request.acceptedById).toEqual(member.id);
  });

  it("accept is refused on an unowned document (403)", async () => {
    const { owner, verification, request } = await setup();
    await verification.update({ ownerUserId: null, unownedAt: new Date() });

    const res = await accept(owner, request.id);

    expect(res.status).toEqual(403);
  });

  it("accept is refused when the document moved to a private collection (400)", async () => {
    const archived = await setup();
    await archived.collection.update({ archivedAt: new Date() });
    let res = await accept(archived.owner, archived.request.id);
    expect(res.status).toEqual(400);
    let body = await res.json();
    expect(body.message).toEqual(
      "This document can no longer receive change requests",
    );

    const personal = await setup();
    const collection = await buildPersonalCollection(personal.owner);
    await personal.document.update({ collectionId: collection.id });
    res = await accept(personal.owner, personal.request.id);
    expect(res.status).toEqual(400);
    body = await res.json();
    expect(body.message).toEqual(
      "This document can no longer receive change requests",
    );

    for (const { request } of [archived, personal]) {
      await request.reload();
      expect(request.status).toEqual(ChangeRequestStatus.Open);
    }
  });

  it("accept returns 409 when the proposal changed after review", async () => {
    const { owner, author, document, request } = await setup();
    const info = await server.post("/api/changeRequests.info", owner, {
      body: { id: request.id },
    });
    const reviewed = (await info.json()).data.proposalHash;
    expect(reviewed).toEqual(await proposalHashOf(request.id));

    // The author updates the proposal while the review page is open.
    await request.update({ status: ChangeRequestStatus.NeedsRebase });
    for (const [route, body] of [
      ["rebase", { id: request.id }],
      [
        "update",
        {
          id: request.id,
          title: "Another title",
          content: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Text never reviewed" }],
              },
            ],
          },
        },
      ],
      ["submit", { id: request.id }],
    ] as const) {
      const res = await server.post(`/api/changeRequests.${route}`, author, {
        body,
      });
      expect(res.status).toEqual(200);
    }
    const eventsBefore = await Event.count({
      where: { documentId: document.id },
    });

    const res = await accept(owner, request.id, reviewed);
    const body = await res.json();

    expect(res.status).toEqual(409);
    expect(body).toEqual({
      ok: false,
      error: "change_request_conflict",
      status: 409,
      message: "The proposal changed since you opened it",
    });
    const reloaded = await reload(document);
    expect(reloaded.title).toEqual(document.title);
    expect(reloaded.content).toEqual(document.content);
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Open);
    expect(request.acceptedById).toBeNull();
    expect(await Event.count({ where: { documentId: document.id } })).toEqual(
      eventsBefore,
    );

    // Once the owner has seen the new proposal, it can be accepted.
    const fresh = await server.post("/api/changeRequests.info", owner, {
      body: { id: request.id },
    });
    const accepted = await accept(
      owner,
      request.id,
      (await fresh.json()).data.proposalHash,
    );
    expect(accepted.status).toEqual(200);
    expect((await reload(document)).title).toEqual("Another title");
  });

  it("accept returns 409 when the same proposal was resubmitted on a new base", async () => {
    const { owner, author, document, request } = await setup();
    const info = await server.post("/api/changeRequests.info", owner, {
      body: { id: request.id },
    });
    const reviewed = (await info.json()).data.proposalHash;

    // The document changes, and the author proposes the same text again on it.
    await document.update({ title: "Edited directly" });
    await request.update({ status: ChangeRequestStatus.NeedsRebase });
    for (const [route, body] of [
      ["rebase", { id: request.id }],
      [
        "update",
        { id: request.id, title: proposedTitle, content: proposedContent },
      ],
      ["submit", { id: request.id }],
    ] as const) {
      const res = await server.post(`/api/changeRequests.${route}`, author, {
        body,
      });
      expect(res.status).toEqual(200);
    }

    const res = await accept(owner, request.id, reviewed);

    expect(res.status).toEqual(409);
    expect((await res.json()).error).toEqual("change_request_conflict");
    expect((await reload(document)).title).toEqual("Edited directly");
  });

  it("accept without a proposalHash returns 400", async () => {
    const { owner, document, request } = await setup();

    const res = await server.post("/api/changeRequests.accept", owner, {
      body: { id: request.id },
    });

    expect(res.status).toEqual(400);
    expect((await reload(document)).title).toEqual(document.title);
  });

  it("accept with an API key returns 403", async () => {
    const { owner, document, request } = await setup();
    const apiKey = await buildApiKey({ userId: owner.id });

    const res = await server.post("/api/changeRequests.accept", {
      headers: { authorization: `Bearer ${apiKey.value}` },
      body: { id: request.id, proposalHash: await proposalHashOf(request.id) },
    });

    expect(res.status).toEqual(403);
    const reloaded = await reload(document);
    expect(reloaded.title).toEqual(document.title);
  });
});

describe("#changeRequests.reject", () => {
  it("reject without a reason returns 400", async () => {
    const { owner, request } = await setup();

    for (const body of [{ id: request.id }, { id: request.id, reason: "  " }]) {
      const res = await server.post("/api/changeRequests.reject", owner, {
        body,
      });
      expect(res.status).toEqual(400);
    }
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Open);
  });

  it("reject stores the reason and emits changeRequests.reject", async () => {
    const { owner, document, request } = await setup();
    await request.update({ status: ChangeRequestStatus.NeedsRebase });

    const res = await server.post("/api/changeRequests.reject", owner, {
      body: { id: request.id, reason: "  Not accurate  " },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.status).toEqual(ChangeRequestStatus.Rejected);
    expect(body.data.rejectReason).toEqual("Not accurate");
    await request.reload();
    expect(request.status).toEqual(ChangeRequestStatus.Rejected);
    expect(request.rejectedById).toEqual(owner.id);
    expect(request.rejectReason).toEqual("Not accurate");
    expect(request.statusChangedAt).not.toBeNull();
    const events = await Event.findAll({
      where: { name: "changeRequests.reject", modelId: request.id },
    });
    expect(events.length).toEqual(1);
    expect(events[0].documentId).toEqual(document.id);

    const again = await server.post("/api/changeRequests.reject", owner, {
      body: { id: request.id, reason: "Twice" },
    });
    expect(again.status).toEqual(400);
  });

  it("reject is refused for the author and for a reader (403)", async () => {
    const { team, author, request } = await setup();
    const reader = await buildUser({ teamId: team.id });

    for (const user of [author, reader]) {
      const res = await server.post("/api/changeRequests.reject", user, {
        body: { id: request.id, reason: "No" },
      });
      expect(res.status).toEqual(403);
    }
  });
});
