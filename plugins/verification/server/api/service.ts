import type Router from "@koa/router";
import type { Next } from "koa";
import { Op, Sequelize } from "sequelize";
import type { WhereOptions } from "sequelize";
import { UserRole } from "@shared/types";
import { AuthorizationError, NotFoundError } from "@server/errors";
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
import pagination, {
  paginateQuery,
} from "@server/routes/api/middlewares/pagination";
import { AuthenticationType } from "@server/types";
import type { Context } from "@server/types";
import {
  DefaultVerificationPeriodMonths,
  VerificationStatus,
} from "../../shared/types";
import { eligibleDocumentInclude } from "../queries";
import { presentChangeRequestServiceItem } from "../presenters/changeRequestServiceItem";
import { presentServiceItem } from "../presenters/serviceItem";
import { VerificationRules } from "../VerificationRules";
import { VerificationService } from "../VerificationService";
import * as T from "./schema";

/** The routes outline-kms calls, an API key for them must allow only these. */
const ServiceRoutes = [
  "verifications.serviceExpired",
  "verifications.serviceChanged",
  "verifications.serviceInfo",
  "verifications.serviceAdmins",
  "verifications.serviceChangeRequest",
  "verifications.markOutdated",
];

const ServiceScopes = ServiceRoutes.map((route) => `/api/${route}`);

/**
 * Mounts the routes used by outline-kms on the verification router. They need
 * an admin's API key scoped to these routes only, do not check access to
 * single documents and only ever lower trust.
 *
 * @param router the router to add the routes to.
 */
export function registerServiceRoutes(router: Router) {
  router.post(
    "verifications.serviceExpired",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    pagination(),
    validate(T.VerificationsServiceExpiredSchema),
    async (ctx: Context<T.VerificationsServiceExpiredReq>) => {
      const { user } = ctx.auth;

      // The period is the document, collection, workspace or default period.
      const expired = Sequelize.literal(`
        "document_verification"."verifiedAt" + make_interval(months => COALESCE(
          "document_verification"."periodMonths",
          (SELECT vp."months" FROM "verification_periods" vp
            WHERE vp."teamId" = "document_verification"."teamId"
            AND vp."collectionId" = "document"."collectionId"),
          (SELECT vp."months" FROM "verification_periods" vp
            WHERE vp."teamId" = "document_verification"."teamId"
            AND vp."collectionId" IS NULL),
          ${DefaultVerificationPeriodMonths}
        )) <= NOW()
      `);

      await respondWithItems(ctx, {
        teamId: user.teamId,
        where: {
          status: {
            [Op.in]: [
              VerificationStatus.Verified,
              VerificationStatus.Unverified,
            ],
          },
          verifiedAt: { [Op.ne]: null },
          [Op.and]: [expired],
        },
        order: [["verifiedAt", "ASC"]],
      });
    }
  );

  router.post(
    "verifications.serviceChanged",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    pagination(),
    validate(T.VerificationsServiceChangedSchema),
    async (ctx: Context<T.VerificationsServiceChangedReq>) => {
      const { since, kind } = ctx.input.body;
      const { user } = ctx.auth;
      const sinceDate = new Date(since);

      if (kind === "outdated") {
        await respondWithItems(ctx, {
          teamId: user.teamId,
          where: {
            status: VerificationStatus.Outdated,
            outdatedAt: { [Op.gte]: sinceDate },
          },
          order: [["outdatedAt", "ASC"]],
        });
        return;
      }

      await respondWithItems(ctx, {
        teamId: user.teamId,
        where: {
          ownerUserId: null,
          ownerGroupId: null,
          unownedAt: { [Op.gte]: sinceDate },
        },
        order: [["unownedAt", "ASC"]],
      });
    }
  );

  router.post(
    "verifications.serviceInfo",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    validate(T.VerificationsServiceInfoSchema),
    async (ctx: Context<T.VerificationsServiceInfoReq>) => {
      const { documentId } = ctx.input.body;
      const { user } = ctx.auth;

      const document = await Document.findOne({
        where: { id: documentId, teamId: user.teamId },
      });
      if (!document || !(await VerificationRules.isEligible(document))) {
        throw NotFoundError("Document could not be found");
      }

      const verification =
        await DocumentVerification.findOrBuildForDocument(document);
      ctx.body = { data: await presentServiceItem(verification, document) };
    }
  );

  router.post(
    "verifications.serviceChangeRequest",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    validate(T.VerificationsServiceChangeRequestSchema),
    async (ctx: Context<T.VerificationsServiceChangeRequestReq>) => {
      const { changeRequestId, event, commentId } = ctx.input.body;
      const { user } = ctx.auth;

      const request = await ChangeRequest.findOne({
        where: { id: changeRequestId, teamId: user.teamId },
      });
      const document =
        request &&
        (await Document.findOne({
          where: { id: request.documentId, teamId: user.teamId },
        }));
      if (
        !request ||
        !document ||
        !(await VerificationRules.isEligible(document))
      ) {
        throw NotFoundError("Change request could not be found");
      }

      const comment = commentId
        ? await ChangeRequestComment.findOne({
            where: { id: commentId, changeRequestId: request.id },
          })
        : null;
      if (event === "changeRequests.comment" && !comment) {
        throw NotFoundError("Comment could not be found");
      }

      const verification =
        await DocumentVerification.findOrBuildForDocument(document);
      ctx.body = {
        data: await presentChangeRequestServiceItem({
          request,
          document,
          verification,
          event,
          comment,
        }),
      };
    }
  );

  router.post(
    "verifications.serviceAdmins",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    validate(T.VerificationsServiceAdminsSchema),
    async (ctx: Context<T.VerificationsServiceAdminsReq>) => {
      const { user } = ctx.auth;

      const admins = await User.findAll({
        where: {
          teamId: user.teamId,
          role: UserRole.Admin,
          suspendedAt: null,
        },
        order: [["name", "ASC"]],
      });

      ctx.body = {
        data: admins.flatMap((admin) =>
          admin.email ? [{ name: admin.name, email: admin.email }] : []
        ),
      };
    }
  );

  router.post(
    "verifications.markOutdated",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    validate(T.VerificationsMarkOutdatedSchema),
    transaction(),
    async (ctx: Context<T.VerificationsMarkOutdatedReq>) => {
      const { documentId, reasonKind, reasonText } = ctx.input.body;
      const { user } = ctx.auth;

      const document = await Document.findOne({
        where: { id: documentId, teamId: user.teamId },
        transaction: ctx.transaction,
      });
      if (!document || !(await VerificationRules.isEligible(document))) {
        throw NotFoundError("Document could not be found");
      }

      const verification = await VerificationService.lockForDocument(
        document,
        ctx.transaction
      );
      await VerificationService.markOutdated(
        verification,
        document,
        reasonKind,
        reasonText,
        VerificationService.actorFromContext(ctx)
      );

      ctx.body = { data: await presentServiceItem(verification, document) };
    }
  );
}

/**
 * Rejects requests that are not made with an API key scoped to the service
 * routes only. A session, an unscoped key or a key that can call any other
 * route is refused, so a general admin credential cannot use these routes.
 *
 * @param ctx the API context.
 * @param next the next middleware.
 * @throws AuthorizationError if the credential is not a scoped service key.
 */
async function serviceKeyOnly(ctx: Context, next: Next) {
  const { type, scope } = ctx.auth;
  const scoped =
    type === AuthenticationType.API &&
    !!scope &&
    scope.length > 0 &&
    scope.every((entry) => ServiceScopes.includes(entry));

  if (!scoped) {
    throw AuthorizationError(
      "An API key scoped to the verification service routes is required"
    );
  }

  return next();
}

interface ServiceQuery {
  teamId: string;
  where: WhereOptions<DocumentVerification>;
  order: [string, "ASC" | "DESC"][];
}

/**
 * Responds with a page of service items for eligible documents of the team
 * whose verification state matches the query.
 */
async function respondWithItems(ctx: Context, query: ServiceQuery) {
  const options = {
    where: { ...query.where, teamId: query.teamId },
    include: [eligibleDocumentInclude()],
  };

  const { results, pagination: page } = await paginateQuery(
    ctx,
    (opts) =>
      DocumentVerification.findAll({
        ...options,
        order: [...query.order, ["id", "ASC"]],
        offset: opts.offset,
        limit: opts.limit,
      }),
    () => DocumentVerification.count(options)
  );

  ctx.body = {
    pagination: page,
    data: await Promise.all(
      results.map((verification) =>
        presentServiceItem(verification, verification.document)
      )
    ),
  };
}
