import { ChangeRequestStatus } from "plugins/verification/shared/changeRequests";
import { subDays } from "date-fns";
import teamPermanentDeleter from "@server/commands/teamPermanentDeleter";
import {
  buildChangeRequest,
  buildChangeRequestComment,
  buildDocument,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import Document from "./Document";
import ChangeRequest from "./ChangeRequest";
import ChangeRequestComment from "./ChangeRequestComment";

describe("ChangeRequest", () => {
  it("rejects a request with both a user and a service author", async () => {
    const user = await buildUser();
    await expect(
      buildChangeRequest({
        teamId: user.teamId,
        authorUserId: user.id,
        authorServiceName: "bot",
      })
    ).rejects.toThrow();
  });

  it("rejects a request with neither author", async () => {
    const user = await buildUser();
    await expect(
      buildChangeRequest({
        teamId: user.teamId,
        createdById: user.id,
        authorUserId: null,
        authorServiceName: null,
      })
    ).rejects.toThrow();
  });

  it("rejects a summary over 1000 characters", async () => {
    await expect(
      buildChangeRequest({ summary: "a".repeat(1001) })
    ).rejects.toThrow();
  });

  it("rejects a title over 100 characters and a reason over 1000", async () => {
    await expect(
      buildChangeRequest({ title: "a".repeat(101) })
    ).rejects.toThrow();
    await expect(
      buildChangeRequest({ rejectReason: "a".repeat(1001) })
    ).rejects.toThrow();
  });

  it("derives isServiceAuthored and isSubmitted", async () => {
    const draft = await buildChangeRequest({
      status: ChangeRequestStatus.Draft,
    });
    expect(draft.isServiceAuthored).toBe(false);
    expect(draft.isSubmitted).toBe(false);

    const service = await buildChangeRequest({
      authorUserId: null,
      authorServiceName: "bot",
      submittedAt: new Date(),
    });
    expect(service.isServiceAuthored).toBe(true);
    expect(service.isSubmitted).toBe(true);
  });

  it("copies the base from the document", async () => {
    const document = await buildDocument();
    const request = await buildChangeRequest({
      documentId: document.id,
      teamId: document.teamId,
    });
    expect(request.baseTitle).toEqual(document.title);
    expect(request.baseHash).toHaveLength(64);
  });

  it("is deleted with its document on permanent delete", async () => {
    const request = await buildChangeRequest();
    await buildChangeRequestComment({
      teamId: request.teamId,
      changeRequestId: request.id,
    });
    const document = await Document.findByPk(request.documentId, {
      rejectOnEmpty: true,
    });
    await document.destroy({ force: true });

    expect(await ChangeRequest.count({ where: { id: request.id } })).toBe(0);
    expect(
      await ChangeRequestComment.count({
        where: { changeRequestId: request.id },
      })
    ).toBe(0);
  });

  it("is deleted with its team", async () => {
    const team = await buildTeam({ deletedAt: subDays(new Date(), 90) });
    const request = await buildChangeRequest({ teamId: team.id });
    await buildChangeRequestComment({
      teamId: team.id,
      changeRequestId: request.id,
    });

    await teamPermanentDeleter(team);

    expect(await ChangeRequest.count({ where: { id: request.id } })).toBe(0);
    expect(
      await ChangeRequestComment.count({
        where: { changeRequestId: request.id },
      })
    ).toBe(0);
  });
});
