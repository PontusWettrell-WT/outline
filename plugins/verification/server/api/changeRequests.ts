import Router from "@koa/router";
import { Op, Sequelize } from "sequelize";
import type { WhereOptions } from "sequelize";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  ChangeRequest,
  ChangeRequestComment,
  Document,
  DocumentVerification,
  User,
} from "@server/models";
import pagination from "@server/routes/api/middlewares/pagination";
import { authorize } from "@server/policies";
import { AuthenticationType } from "@server/types";
import type { Context } from "@server/types";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { ChangeRequestService } from "../ChangeRequestService";
import { VerificationRules } from "../VerificationRules";
import { VerificationService } from "../VerificationService";
import { presentChangeRequest } from "../presenters/changeRequest";
import { presentChangeRequestComment } from "../presenters/changeRequestComment";
import * as T from "./changeRequestSchema";
import { registerChangeRequestServiceRoutes } from "./changeRequestsService";

const router = new Router();

// Only a person may propose a change, never an API key, OAuth app or agent.
router.post(
  "changeRequests.create",
  auth({ type: AuthenticationType.APP }),
  validate(T.ChangeRequestsCreateSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsCreateReq>) => {
    const { documentId } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await Document.findByPk(documentId, {
      userId: user.id,
      transaction: ctx.transaction,
      rejectOnEmpty: true,
    });
    authorize(user, "changeRequestCreate", document);

    const request = await ChangeRequestService.createDraft(
      document,
      user,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentChangeRequest(request, document, user, {
        full: true,
      }),
    };
  }
);

router.post(
  "changeRequests.info",
  auth(),
  validate(T.ChangeRequestsInfoSchema),
  async (ctx: Context<T.ChangeRequestsInfoReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;

    const { request, document, verification } =
      await ChangeRequestService.loadVisible(id, user);

    ctx.body = {
      data: await presentChangeRequest(request, document, user, {
        full: true,
        verification,
      }),
    };
  }
);

router.post(
  "changeRequests.list",
  auth(),
  pagination(),
  validate(T.ChangeRequestsListSchema),
  async (ctx: Context<T.ChangeRequestsListReq>) => {
    const { documentId, statuses } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await Document.findByPk(documentId, {
      userId: user.id,
      rejectOnEmpty: true,
    });
    authorize(user, "read", document);

    // Requests on an ineligible document are hidden until it is eligible again.
    if (!(await VerificationRules.isEligible(document))) {
      ctx.body = {
        pagination: { ...ctx.state.pagination, total: 0 },
        data: [],
      };
      return;
    }

    const where: WhereOptions<ChangeRequest> = {
      teamId: user.teamId,
      documentId: document.id,
      // A Draft is visible only to its author.
      [Op.or]: [
        { status: { [Op.ne]: ChangeRequestStatus.Draft } },
        { authorUserId: user.id },
      ],
      ...(statuses ? { status: { [Op.in]: statuses } } : {}),
      // Agent requests quote Slack, which guests may not see.
      ...(user.isGuest ? { authorUserId: { [Op.ne]: null } } : {}),
    };

    const [requests, total, verification] = await Promise.all([
      ChangeRequest.findAll({
        where,
        include: [{ model: User, as: "authorUser", paranoid: false }],
        order: [
          [
            Sequelize.literal(
              `CASE WHEN "change_request"."status" IN ('open', 'needs_rebase') THEN 0 ELSE 1 END`
            ),
            "ASC",
          ],
          ["statusChangedAt", "DESC NULLS LAST"],
          ["createdAt", "DESC"],
        ],
        offset: ctx.state.pagination.offset,
        limit: ctx.state.pagination.limit,
      }),
      ChangeRequest.count({ where }),
      DocumentVerification.findOrBuildForDocument(document),
    ]);

    ctx.body = {
      pagination: { ...ctx.state.pagination, total },
      data: await Promise.all(
        requests.map((request) =>
          presentChangeRequest(request, document, user, {
            full: false,
            verification,
          })
        )
      ),
    };
  }
);

router.post(
  "changeRequests.update",
  auth(),
  validate(T.ChangeRequestsUpdateSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsUpdateReq>) => {
    const { id, title, content, summary } = ctx.input.body;
    const { user } = ctx.auth;

    const { request, document, verification } =
      await ChangeRequestService.loadVisible(id, user, {
        transaction: ctx.transaction,
      });
    await ChangeRequestService.updateDraft(
      request,
      user,
      { title, content, summary },
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentChangeRequest(request, document, user, {
        full: true,
        verification,
      }),
    };
  }
);

router.post(
  "changeRequests.submit",
  auth(),
  validate(T.ChangeRequestsSubmitSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsSubmitReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;

    const { request, document, verification } =
      await ChangeRequestService.loadVisible(id, user, {
        lock: true,
        transaction: ctx.transaction,
      });
    await ChangeRequestService.submit(
      request,
      user,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentChangeRequest(request, document, user, {
        full: true,
        verification,
      }),
    };
  }
);

router.post(
  "changeRequests.withdraw",
  auth(),
  validate(T.ChangeRequestsWithdrawSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsWithdrawReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;

    const { request, document, verification } =
      await ChangeRequestService.loadVisible(id, user, {
        lock: true,
        transaction: ctx.transaction,
      });
    const withdrawn = await ChangeRequestService.withdraw(
      request,
      user,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = withdrawn
      ? {
          data: await presentChangeRequest(withdrawn, document, user, {
            full: true,
            verification,
          }),
        }
      : { success: true };
  }
);

router.post(
  "changeRequests.rebase",
  auth(),
  validate(T.ChangeRequestsRebaseSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsRebaseReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;

    const { request, document, verification } =
      await ChangeRequestService.loadVisible(id, user, {
        lock: true,
        transaction: ctx.transaction,
      });
    await ChangeRequestService.rebase(
      request,
      user,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentChangeRequest(request, document, user, {
        full: true,
        verification,
      }),
    };
  }
);

// Only a person may accept or reject, never an API key, OAuth app or agent.
router.post(
  "changeRequests.accept",
  auth({ type: AuthenticationType.APP }),
  validate(T.ChangeRequestsAcceptSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsAcceptReq>) => {
    const { id, proposalHash } = ctx.input.body;
    const { user } = ctx.auth;

    const { request, document } = await ChangeRequestService.loadVisible(
      id,
      user,
      { transaction: ctx.transaction, allowIneligible: true }
    );
    const result = await ChangeRequestService.accept(
      ctx,
      request,
      user,
      proposalHash
    );

    // Conflicts are answered without throwing, so that the transaction
    // commits the request's move to Needs Rebase.
    if (result === "stale_proposal") {
      ctx.status = 409;
      ctx.body = {
        ok: false,
        error: "change_request_conflict",
        status: 409,
        message: "The proposal changed since you opened it",
      };
      return;
    }
    if (result === "conflict") {
      ctx.status = 409;
      ctx.body = {
        ok: false,
        error: "document_conflict",
        status: 409,
        message: "The document changed since you proposed this",
      };
      return;
    }

    const verification = await DocumentVerification.findOrBuildForDocument(
      document,
      { transaction: ctx.transaction }
    );
    ctx.body = {
      data: await presentChangeRequest(request, document, user, {
        full: true,
        verification,
      }),
    };
  }
);

router.post(
  "changeRequests.reject",
  auth({ type: AuthenticationType.APP }),
  validate(T.ChangeRequestsRejectSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsRejectReq>) => {
    const { id, reason } = ctx.input.body;
    const { user } = ctx.auth;

    const { request, document, verification } =
      await ChangeRequestService.loadVisible(id, user, {
        transaction: ctx.transaction,
        allowIneligible: true,
      });
    await ChangeRequestService.reject(
      request,
      user,
      reason,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentChangeRequest(request, document, user, {
        full: true,
        verification,
      }),
    };
  }
);

router.post(
  "changeRequests.comment",
  auth(),
  validate(T.ChangeRequestsCommentSchema),
  transaction(),
  async (ctx: Context<T.ChangeRequestsCommentReq>) => {
    const { id, text } = ctx.input.body;
    const { user } = ctx.auth;

    const { request } = await ChangeRequestService.loadVisible(id, user, {
      transaction: ctx.transaction,
    });
    const comment = await ChangeRequestService.comment(
      request,
      user,
      text,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = { data: await presentChangeRequestComment(comment) };
  }
);

router.post(
  "changeRequests.comments",
  auth(),
  pagination(),
  validate(T.ChangeRequestsCommentsSchema),
  async (ctx: Context<T.ChangeRequestsCommentsReq>) => {
    const { id } = ctx.input.body;
    const { user } = ctx.auth;

    const { request } = await ChangeRequestService.loadVisible(id, user);
    const where = { changeRequestId: request.id, teamId: user.teamId };
    const [comments, total] = await Promise.all([
      ChangeRequestComment.findAll({
        where,
        include: [{ model: User, as: "user", paranoid: false }],
        order: [
          ["createdAt", "ASC"],
          ["id", "ASC"],
        ],
        offset: ctx.state.pagination.offset,
        limit: ctx.state.pagination.limit,
      }),
      ChangeRequestComment.count({ where }),
    ]);

    ctx.body = {
      pagination: { ...ctx.state.pagination, total },
      data: await Promise.all(comments.map(presentChangeRequestComment)),
    };
  }
);

registerChangeRequestServiceRoutes(router);

export default router;
