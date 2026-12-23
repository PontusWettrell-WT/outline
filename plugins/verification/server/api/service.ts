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
  DriftCheck,
  SlackChannel,
  User,
} from "@server/models";
import pagination, {
  paginateQuery,
} from "@server/routes/api/middlewares/pagination";
import { AuthenticationType } from "@server/types";
import type { Context } from "@server/types";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import {
  DefaultVerificationPeriodMonths,
  LinkedSourceKind,
  MaintenanceAgentName,
  MaintenanceMode,
  VerificationStatus,
} from "../../shared/types";
import type { DriftDueItem } from "../../shared/types";
import { cachedChannelsFor } from "../linkedSources";
import { effectiveModesFor } from "../maintenanceModes";
import { presentDriftDueItem } from "../presenters/driftDueItem";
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
  "verifications.serviceSyncSlackChannels",
  "verifications.serviceDriftDue",
  "verifications.serviceRecordDriftCheck",
];

/** A document is due for a drift check this long after the last one. */
const DriftCadenceHours = 47;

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
      const {
        documentId,
        reasonKind,
        reasonText,
        expectedHash,
        expectedVerifiedAt,
      } = ctx.input.body;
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
        VerificationService.actorFromContext(ctx),
        expectedHash,
        expectedVerifiedAt
      );

      ctx.body = { data: await presentServiceItem(verification, document) };
    }
  );

  router.post(
    "verifications.serviceSyncSlackChannels",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    validate(T.VerificationsServiceSyncSlackChannelsSchema),
    transaction(),
    async (ctx: Context<T.VerificationsServiceSyncSlackChannelsReq>) => {
      const { channels } = ctx.input.body;
      const { user } = ctx.auth;
      const tx = ctx.transaction;
      const teamId = user.teamId;
      const syncedAt = new Date();

      // The last entry wins if a channel is listed twice.
      const unique = [
        ...new Map(channels.map((c) => [c.channelId, c])).values(),
      ];

      const existing = await SlackChannel.findAll({
        where: { teamId },
        transaction: tx,
      });
      const known = new Map(existing.map((row) => [row.channelId, row]));
      const listed = new Set(unique.map((c) => c.channelId));

      await SlackChannel.destroy({
        where: {
          id: existing.filter((r) => !listed.has(r.channelId)).map((r) => r.id),
        },
        transaction: tx,
      });
      for (const channel of unique) {
        const row = known.get(channel.channelId);
        if (row) {
          await row.update(
            { name: channel.name, syncedAt },
            { transaction: tx }
          );
        } else {
          await SlackChannel.create(
            {
              teamId,
              channelId: channel.channelId,
              name: channel.name,
              syncedAt,
            },
            { transaction: tx }
          );
        }
      }

      ctx.body = { data: { count: unique.length } };
    }
  );

  router.post(
    "verifications.serviceDriftDue",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    pagination(),
    validate(T.VerificationsServiceDriftDueSchema),
    async (ctx: Context<T.VerificationsServiceDriftDueReq>) => {
      const { user } = ctx.auth;

      // Never checked, or last checked more than 47 hours ago: the 48 hour
      // cadence minus an hour of slack.
      const due = Sequelize.literal(`NOT EXISTS (
        SELECT 1 FROM "drift_checks" dc
        WHERE dc."documentId" = "document_verification"."documentId"
        AND dc."lastCheckedAt" >= NOW() - interval '${DriftCadenceHours} hours'
      )`);

      // Pagination happens in SQL, so the SQL must already drop (nearly) every
      // document the companion cannot use, to keep pages close to full. Here
      // that is: at least one linked, non-excluded channel on the document or
      // on its collection. A document that excludes all of its inherited
      // channels, or whose channels are all gone from the cached channel
      // list, still passes this and is dropped below, which makes a page
      // shorter than the limit. The companion pages until an empty page, so a
      // short page does not end the list.
      const hasChannels = Sequelize.literal(`EXISTS (
        SELECT 1 FROM "linked_sources" ls
        WHERE ls."teamId" = "document_verification"."teamId"
        AND ls."kind" = '${LinkedSourceKind.SlackChannel}'
        AND ls."excluded" = false
        AND (
          ls."documentId" = "document_verification"."documentId"
          OR ls."collectionId" = "document"."collectionId"
        )
      )`);

      const options = {
        where: {
          teamId: user.teamId,
          status: VerificationStatus.Verified,
          verifiedAt: { [Op.ne]: null },
          [Op.and]: [due, hasChannels],
        } as WhereOptions<DocumentVerification>,
        include: [eligibleDocumentInclude()],
      };

      const { results, pagination: page } = await paginateQuery(
        ctx,
        (opts) =>
          DocumentVerification.findAll({
            ...options,
            order: [
              ["verifiedAt", "ASC"],
              ["id", "ASC"],
            ],
            offset: opts.offset,
            limit: opts.limit,
          }),
        () => DocumentVerification.count(options)
      );

      const documents = results.map((v) => v.document);
      const [channels, modes, requests, checks] = await Promise.all([
        cachedChannelsFor(documents, user.teamId),
        effectiveModesFor(documents),
        ChangeRequest.findAll({
          where: {
            documentId: documents.map((d) => d.id),
            authorServiceName: MaintenanceAgentName,
            status: [ChangeRequestStatus.Open, ChangeRequestStatus.NeedsRebase],
          },
          order: [["createdAt", "DESC"]],
        }),
        DriftCheck.findAll({
          where: { documentId: documents.map((d) => d.id) },
        }),
      ]);
      const checkByDocument = new Map(checks.map((c) => [c.documentId, c]));
      // Newest first, so the first request seen per document is the newest.
      const requestByDocument = new Map<string, ChangeRequest>();
      for (const request of requests) {
        if (!requestByDocument.has(request.documentId)) {
          requestByDocument.set(request.documentId, request);
        }
      }

      const items: DriftDueItem[] = [];
      for (const verification of results) {
        const effective = channels.get(verification.documentId) ?? [];
        if (!effective.length) {
          continue;
        }
        items.push(
          await presentDriftDueItem(
            verification,
            verification.document,
            effective,
            checkByDocument.get(verification.documentId),
            modes.get(verification.documentId) ?? MaintenanceMode.Manual,
            requestByDocument.get(verification.documentId)
          )
        );
      }

      ctx.body = { pagination: page, data: items };
    }
  );

  router.post(
    "verifications.serviceRecordDriftCheck",
    auth({ role: UserRole.Admin, type: AuthenticationType.API }),
    serviceKeyOnly,
    validate(T.VerificationsServiceRecordDriftCheckSchema),
    transaction(),
    async (ctx: Context<T.VerificationsServiceRecordDriftCheckReq>) => {
      const { documentId, checkedAt, channelCursors, result, conflict } =
        ctx.input.body;
      const { user } = ctx.auth;
      const tx = ctx.transaction;

      const document = await Document.findOne({
        where: { id: documentId, teamId: user.teamId },
        attributes: ["id"],
        transaction: tx,
      });
      if (!document) {
        throw NotFoundError("Document could not be found");
      }

      const existing = await DriftCheck.findByPk(document.id, {
        transaction: tx,
      });

      const values = {
        teamId: user.teamId,
        lastCheckedAt: new Date(checkedAt),
        channelCursors: { ...existing?.channelCursors, ...channelCursors },
        lastResult: result,
        lastConflict: result === "conflict" ? (conflict ?? null) : null,
      };
      if (existing) {
        await existing.update(values, { transaction: tx });
      } else {
        await DriftCheck.create(
          { documentId: document.id, ...values },
          { transaction: tx }
        );
      }

      ctx.body = { data: { documentId: document.id } };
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
