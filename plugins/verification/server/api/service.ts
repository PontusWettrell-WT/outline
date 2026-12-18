import type Router from "@koa/router";
import { Op, Sequelize } from "sequelize";
import type { WhereOptions } from "sequelize";
import { UserRole } from "@shared/types";
import { NotFoundError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  Collection,
  Document,
  DocumentVerification,
  User,
} from "@server/models";
import pagination, {
  paginateQuery,
} from "@server/routes/api/middlewares/pagination";
import type { APIContext } from "@server/types";
import { VerificationStatus } from "../../shared/types";
import { presentServiceItem } from "../presenters/serviceItem";
import { VerificationRules } from "../VerificationRules";
import { VerificationService } from "../VerificationService";
import * as T from "./schema";

/**
 * Mounts the routes used by outline-kms on the verification router. They need
 * an admin, do not check access to single documents and only ever lower trust.
 *
 * @param router the router to add the routes to.
 */
export function registerServiceRoutes(router: Router) {
  router.post(
    "verifications.serviceExpired",
    auth({ role: UserRole.Admin }),
    pagination(),
    validate(T.VerificationsServiceExpiredSchema),
    async (ctx: APIContext<T.VerificationsServiceExpiredReq>) => {
      const { user } = ctx.state.auth;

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
          6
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
    auth({ role: UserRole.Admin }),
    pagination(),
    validate(T.VerificationsServiceChangedSchema),
    async (ctx: APIContext<T.VerificationsServiceChangedReq>) => {
      const { since, kind } = ctx.input.body;
      const { user } = ctx.state.auth;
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
    auth({ role: UserRole.Admin }),
    validate(T.VerificationsServiceInfoSchema),
    async (ctx: APIContext<T.VerificationsServiceInfoReq>) => {
      const { documentId } = ctx.input.body;
      const { user } = ctx.state.auth;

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
    "verifications.serviceAdmins",
    auth({ role: UserRole.Admin }),
    validate(T.VerificationsServiceAdminsSchema),
    async (ctx: APIContext<T.VerificationsServiceAdminsReq>) => {
      const { user } = ctx.state.auth;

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
    auth({ role: UserRole.Admin }),
    validate(T.VerificationsMarkOutdatedSchema),
    transaction(),
    async (ctx: APIContext<T.VerificationsMarkOutdatedReq>) => {
      const { documentId, reasonKind, reasonText } = ctx.input.body;
      const { user } = ctx.state.auth;

      const document = await Document.findOne({
        where: { id: documentId, teamId: user.teamId },
        transaction: ctx.state.transaction,
      });
      if (!document || !(await VerificationRules.isEligible(document))) {
        throw NotFoundError("Document could not be found");
      }

      const verification = await VerificationService.lockForDocument(
        document,
        ctx.state.transaction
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

interface ServiceQuery {
  teamId: string;
  where: WhereOptions<DocumentVerification>;
  order: [string, "ASC" | "DESC"][];
}

/**
 * Responds with a page of service items for eligible documents of the team
 * whose verification state matches the query.
 */
async function respondWithItems(ctx: APIContext, query: ServiceQuery) {
  const options = {
    where: { ...query.where, teamId: query.teamId },
    include: [
      {
        model: Document.unscoped(),
        as: "document",
        required: true,
        where: {
          publishedAt: { [Op.ne]: null },
          template: false,
          archivedAt: null,
          collectionId: { [Op.ne]: null },
        },
        include: [
          {
            model: Collection.unscoped(),
            as: "collection",
            required: true,
            where: { ownerId: null, archivedAt: null },
          },
        ],
      },
    ],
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
