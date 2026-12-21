import { ChangeRequest, Document, Event } from "@server/models";
import {
  buildChangeRequest,
  buildDocument,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import type { DocumentEvent } from "@server/types";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { ChangeRequestProcessor } from "./ChangeRequestProcessor";

function documentEvent(
  name: "documents.update" | "documents.title_change" | "documents.restore",
  document: Document,
  actorId: string
): DocumentEvent {
  return {
    name,
    documentId: document.id,
    collectionId: document.collectionId ?? "",
    teamId: document.teamId,
    actorId,
    createdAt: new Date().toISOString(),
    ip: "127.0.0.1",
  };
}

async function setup() {
  const team = await buildTeam();
  const user = await buildUser({ teamId: team.id });
  const document = await buildDocument({ teamId: team.id, userId: user.id });
  return { team, user, document };
}

async function reload(id: string) {
  return ChangeRequest.findByPk(id, { rejectOnEmpty: true });
}

const editedContent = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Different text" }] },
  ],
};

describe("ChangeRequestProcessor", () => {
  const processor = new ChangeRequestProcessor();

  it("moves an Open request to needs_rebase after a text edit", async () => {
    const { team, user, document } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
    });
    await document.update({ content: editedContent });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(request.id)).status).toEqual(
      ChangeRequestStatus.NeedsRebase
    );
  });

  it("leaves it Open when only a comment mark or the icon changed", async () => {
    const { team, user, document } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
    });
    const stored = await Document.findByPk(document.id, {
      rejectOnEmpty: true,
    });
    const marked = JSON.parse(JSON.stringify(stored.content));
    const first = marked.content[0];
    first.content = (first.content ?? []).map(
      (node: { type: string; marks?: object[] }) =>
        node.type === "text"
          ? {
              ...node,
              marks: [
                ...(node.marks ?? []),
                { type: "comment", attrs: { id: "c1", userId: user.id } },
              ],
            }
          : node
    );
    await document.update({ content: marked, icon: "🙂" });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(request.id)).status).toEqual(ChangeRequestStatus.Open);
  });

  it("leaves Drafts and accepted requests alone", async () => {
    const { team, user, document } = await setup();
    const draft = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      status: ChangeRequestStatus.Draft,
    });
    const accepted = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
      status: ChangeRequestStatus.Accepted,
    });
    await document.update({ content: editedContent });

    await processor.perform(
      documentEvent("documents.update", document, user.id)
    );

    expect((await reload(draft.id)).status).toEqual(ChangeRequestStatus.Draft);
    expect((await reload(accepted.id)).status).toEqual(
      ChangeRequestStatus.Accepted
    );
  });

  it("emits one changeRequests.needs_rebase per moved request", async () => {
    const { team, user, document } = await setup();
    const first = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
    });
    const second = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
    });
    await document.update({ title: "A new title" });

    await processor.perform(
      documentEvent("documents.title_change", document, user.id)
    );

    const events = await Event.findAll({
      where: { name: "changeRequests.needs_rebase", documentId: document.id },
    });
    const byId = (a: string | null, b: string | null) =>
      (a ?? "").localeCompare(b ?? "");
    expect(events.map((e) => e.modelId).sort(byId)).toEqual(
      [first.id, second.id].sort(byId)
    );
    expect(events.every((e) => e.actorId === user.id)).toBe(true);

    // A second run finds nothing Open, so it emits nothing more.
    await processor.perform(
      documentEvent("documents.title_change", document, user.id)
    );
    expect(
      await Event.count({
        where: { name: "changeRequests.needs_rebase", documentId: document.id },
      })
    ).toEqual(2);
  });

  it("on restore with changed text, moves Open requests", async () => {
    const { team, user, document } = await setup();
    const request = await buildChangeRequest({
      teamId: team.id,
      documentId: document.id,
    });
    await document.update({ content: editedContent });

    await processor.perform(
      documentEvent("documents.restore", document, user.id)
    );

    expect((await reload(request.id)).status).toEqual(
      ChangeRequestStatus.NeedsRebase
    );
  });
});
