import type Router from "@koa/router";
import type { Next } from "koa";
import { UserRole } from "@shared/types";
import { AuthorizationError, NotFoundError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { ChangeRequest, Document } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import { AuthenticationType } from "@server/types";
import type { Context } from "@server/types";
import { ChangeRequestService } from "../ChangeRequestService";
import { VerificationRules } from "../VerificationRules";
import { VerificationService } from "../VerificationService";
import { presentChangeRequest } from "../presenters/changeRequest";
import * as T from "./changeRequestSchema";

/** The routes an agent calls, an API key for them must allow only these. */
const ServiceRoutes = [
  "changeRequests.serviceDocument",
  "changeRequests.serviceCreate",
  "changeRequests.serviceUpdate",
  "changeRequests.serviceWithdraw",
];

const ServiceScopes = ServiceRoutes.map((route) => `/api/${route}`);

/**
 * Mounts the routes an agent uses to propose changes. They need an admin's API
 * key scoped to these routes only.
 *
 * @param router the router to add the routes to.
 */
export function registerChangeRequestServiceRoutes(router: Router) {
  router.post(
    "changeRequests.serviceDocument",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    changeRequestServiceKeyOnly,
    validate(T.ChangeRequestsServiceDocumentSchema),
    async (ctx: Context<T.ChangeRequestsServiceDocumentReq>) => {
      const document = await findEligibleDocument(
        ctx,
        ctx.input.body.documentId
      );

      ctx.body = {
        data: {
          documentId: document.id,
          title: document.title,
          text: await DocumentHelper.toMarkdown(document, {
            includeTitle: false,
          }),
          hash: VerificationRules.contentHash(document),
        },
      };
    }
  );

  router.post(
    "changeRequests.serviceCreate",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    changeRequestServiceKeyOnly,
    validate(T.ChangeRequestsServiceCreateSchema),
    transaction(),
    async (ctx: Context<T.ChangeRequestsServiceCreateReq>) => {
      const { documentId, serviceName, ...proposal } = ctx.input.body;
      const { user } = ctx.auth;
      const document = await findEligibleDocument(ctx, documentId);

      const request = await ChangeRequestService.createFromService(
        document,
        serviceName,
        user,
        proposal,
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
    "changeRequests.serviceUpdate",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    changeRequestServiceKeyOnly,
    validate(T.ChangeRequestsServiceUpdateSchema),
    transaction(),
    async (ctx: Context<T.ChangeRequestsServiceUpdateReq>) => {
      const { id, ...proposal } = ctx.input.body;
      const { user } = ctx.auth;
      const request = await findRequest(ctx, id);

      await ChangeRequestService.updateFromService(
        request,
        user,
        proposal,
        VerificationService.actorFromContext(ctx)
      );

      const document = await findEligibleDocument(ctx, request.documentId);
      ctx.body = {
        data: await presentChangeRequest(request, document, user, {
          full: true,
        }),
      };
    }
  );

  router.post(
    "changeRequests.serviceWithdraw",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    changeRequestServiceKeyOnly,
    validate(T.ChangeRequestsServiceWithdrawSchema),
    transaction(),
    async (ctx: Context<T.ChangeRequestsServiceWithdrawReq>) => {
      const { user } = ctx.auth;
      const request = await findRequest(ctx, ctx.input.body.id);

      await ChangeRequestService.withdrawFromService(
        request,
        user,
        VerificationService.actorFromContext(ctx)
      );

      // The document may be archived or deleted, as a request on a page that
      // can no longer receive change requests is withdrawn too.
      const document = await Document.findByPk(request.documentId, {
        userId: user.id,
        paranoid: false,
        transaction: ctx.transaction,
        rejectOnEmpty: true,
      });
      ctx.body = {
        data: await presentChangeRequest(request, document, user, {
          full: true,
        }),
      };
    }
  );
}

/** Finds a request of the key's team, as agents do not check document access. */
async function findRequest(ctx: Context, id: string) {
  const request = await ChangeRequest.findOne({
    where: { id, teamId: ctx.auth.user.teamId },
    transaction: ctx.transaction,
  });
  if (!request) {
    throw NotFoundError("Change request not found");
  }
  return request;
}

/** Finds an eligible document of the key's team, as the agent may read all. */
async function findEligibleDocument(ctx: Context, documentId: string) {
  const { user } = ctx.auth;
  const document = await Document.findByPk(documentId, {
    userId: user.id,
    transaction: ctx.transaction,
  });
  if (
    !document ||
    document.teamId !== user.teamId ||
    !(await VerificationRules.isEligible(document))
  ) {
    throw NotFoundError("Document could not be found");
  }
  return document;
}

/** Requires an API key whose scope lists only the agent routes. */
async function changeRequestServiceKeyOnly(ctx: Context, next: Next) {
  const { type, scope } = ctx.auth;
  const scoped =
    type === AuthenticationType.API &&
    !!scope &&
    scope.length > 0 &&
    scope.every((entry) => ServiceScopes.includes(entry));

  if (!scoped) {
    throw AuthorizationError(
      "An API key scoped to the change request service routes is required"
    );
  }

  return next();
}
