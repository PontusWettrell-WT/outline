import Router from "@koa/router";
import { Op, Sequelize } from "sequelize";
import type { WhereOptions } from "sequelize";
import { AuthorizationError, ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  Collection,
  Document,
  DocumentVerification,
  Group,
  User,
  VerificationPeriod,
} from "@server/models";
import pagination, {
  paginateQuery,
} from "@server/routes/api/middlewares/pagination";
import { authorize } from "@server/policies";
import { AuthenticationType } from "@server/types";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import { sortAttention } from "../../shared/attention";
import type {
  MyDocumentsResponse,
  UnownedDocumentItem,
} from "../../shared/types";
import type { MyDocumentLookups } from "../presenters/myDocument";
import { presentMyDocument } from "../presenters/myDocument";
import {
  eligibleCollectionInclude,
  eligibleDocumentInclude,
  eligibleDocumentWhere,
  listedCollectionAttributes,
  listedDocumentAttributes,
} from "../queries";
import { presentVerification } from "../presenters/verification";
import { VerificationRules } from "../VerificationRules";
import { VerificationService } from "../VerificationService";
import { registerServiceRoutes } from "./service";
import * as T from "./schema";

const router = new Router();

registerServiceRoutes(router);

router.post(
  "verifications.info",
  auth(),
  validate(T.VerificationsInfoSchema),
  async (ctx: Context<T.VerificationsInfoReq>) => {
    const { documentId } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await Document.findByPk(documentId, {
      userId: user.id,
      rejectOnEmpty: true,
    });
    authorize(user, "read", document);

    const verification =
      await DocumentVerification.findOrBuildForDocument(document);

    ctx.body = {
      data: await presentVerification(verification, document, user),
    };
  }
);

router.post(
  "verifications.mine",
  auth(),
  validate(T.VerificationsMineSchema),
  async (ctx: Context<T.VerificationsMineReq>) => {
    const { user } = ctx.auth;
    const now = new Date();

    const [groupIds, collectionIds] = await Promise.all([
      user.groupIds(),
      // oxlint-disable-next-line access/no-direct-collection-ids -- restricts the include of the eligible document, which cannot use accessibleWhere
      user.collectionIds(),
    ]);
    const ownedBy: WhereOptions<DocumentVerification>[] = [
      { ownerUserId: user.id },
    ];
    if (groupIds.length) {
      ownedBy.push(
        { ownerGroupId: { [Op.in]: groupIds } },
        // A backup can only verify when the document has an owner.
        {
          backupGroupId: { [Op.in]: groupIds },
          [Op.or]: [
            { ownerUserId: { [Op.ne]: null } },
            { ownerGroupId: { [Op.ne]: null } },
          ],
        }
      );
    }

    const verifications = await DocumentVerification.findAll({
      where: { teamId: user.teamId, [Op.or]: ownedBy },
      include: [eligibleDocumentInclude(collectionIds, true)],
    });
    const outdatedByIds = [
      ...new Set(verifications.flatMap((v) => v.outdatedById ?? [])),
    ];
    const periodCollectionIds = [
      ...new Set(verifications.flatMap((v) => v.document.collectionId ?? [])),
    ];
    const [groups, periods, outdatedByUsers] = await Promise.all([
      groupIds.length
        ? Group.findAll({ where: { id: groupIds, teamId: user.teamId } })
        : [],
      VerificationPeriod.findAll({
        where: {
          teamId: user.teamId,
          collectionId: { [Op.or]: [null, periodCollectionIds] },
        },
      }),
      outdatedByIds.length
        ? User.findAll({ where: { id: outdatedByIds }, paranoid: false })
        : [],
    ]);
    const lookups: MyDocumentLookups = {
      periods,
      groupIds: new Set(groups.map((group) => group.id)),
      groupNames: new Map(groups.map((group) => [group.id, group.name])),
      outdatedBy: new Map(outdatedByUsers.map((u) => [u.id, u])),
    };

    const documents = verifications
      .map((verification) =>
        presentMyDocument(verification, user, lookups, now)
      )
      .sort(
        (a, b) =>
          a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) ||
          a.documentId.localeCompare(b.documentId)
      );

    const data: MyDocumentsResponse = {
      attention: sortAttention(documents),
      documents,
    };
    ctx.body = { data };
  }
);

router.post(
  "verifications.unowned",
  auth(),
  pagination(),
  validate(T.VerificationsUnownedSchema),
  async (ctx: Context<T.VerificationsUnownedReq>) => {
    const { user } = ctx.auth;

    if (!user.isAdmin) {
      throw AuthorizationError("Admin role required");
    }

    // oxlint-disable-next-line access/no-direct-collection-ids -- restricts the include of the eligible collection, which cannot use accessibleWhere
    const collectionIds = await user.collectionIds();
    // Reads are restricted to the collections the admin can read by the include.
    const options = {
      where: {
        ...eligibleDocumentWhere,
        teamId: user.teamId,
        id: {
          [Op.notIn]: Sequelize.literal(
            `(SELECT "documentId" FROM "document_verifications"
              WHERE "teamId" = :teamId
              AND ("ownerUserId" IS NOT NULL OR "ownerGroupId" IS NOT NULL))`
          ),
        },
      },
      replacements: { teamId: user.teamId },
      include: [
        eligibleCollectionInclude(collectionIds, listedCollectionAttributes),
      ],
    };

    const { results, pagination: page } = await paginateQuery(
      ctx,
      (opts) =>
        Document.unscoped().unsafeFindAll({
          ...options,
          attributes: listedDocumentAttributes,
          order: [
            ["title", "ASC"],
            ["id", "ASC"],
          ],
          offset: opts.offset,
          limit: opts.limit,
        }),
      () => Document.unscoped().unsafeCount(options)
    );

    const verifications = results.length
      ? await DocumentVerification.findAll({
          where: {
            teamId: user.teamId,
            documentId: results.map((document) => document.id),
          },
        })
      : [];
    const unownedAtByDocument = new Map(
      verifications.map((v) => [v.documentId, v.unownedAt])
    );

    const data: UnownedDocumentItem[] = results.map((document) => ({
      documentId: document.id,
      title: document.title,
      url: document.url,
      collectionName: document.collection?.name ?? "",
      unownedAt: unownedAtByDocument.get(document.id)?.toISOString() ?? null,
    }));
    ctx.body = { pagination: page, data };
  }
);

router.post(
  "verifications.assign",
  auth(),
  validate(T.VerificationsAssignSchema),
  transaction(),
  async (ctx: Context<T.VerificationsAssignReq>) => {
    const { documentId, ownerUserId, ownerGroupId, backupGroupId } =
      ctx.input.body;
    const { user } = ctx.auth;

    const document = await loadEligibleDocument(
      ctx,
      documentId,
      "verificationAssign"
    );
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.transaction
    );
    await VerificationService.assign(
      verification,
      document,
      { ownerUserId, ownerGroupId, backupGroupId },
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentVerification(verification, document, user),
    };
  }
);

router.post(
  "verifications.claim",
  auth(),
  validate(T.VerificationsClaimSchema),
  transaction(),
  async (ctx: Context<T.VerificationsClaimReq>) => {
    const { documentId, groupId } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await loadEligibleDocument(
      ctx,
      documentId,
      "verificationClaim"
    );
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.transaction
    );
    await VerificationService.claim(
      verification,
      document,
      user,
      groupId,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentVerification(verification, document, user),
    };
  }
);

// Only a person may verify, never an API key, OAuth app or agent (ADR 0002).
router.post(
  "verifications.verify",
  auth({ type: AuthenticationType.APP }),
  validate(T.VerificationsVerifySchema),
  transaction(),
  async (ctx: Context<T.VerificationsVerifyReq>) => {
    const { documentId } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await loadEligibleDocument(ctx, documentId, "read");
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.transaction
    );
    await VerificationService.verify(
      verification,
      document,
      user,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentVerification(verification, document, user),
    };
  }
);

router.post(
  "verifications.flag",
  auth(),
  rateLimiter(RateLimiterStrategy.TenPerHour),
  validate(T.VerificationsFlagSchema),
  transaction(),
  async (ctx: Context<T.VerificationsFlagReq>) => {
    const { documentId, reason } = ctx.input.body;
    const { user } = ctx.auth;

    const document = await loadEligibleDocument(
      ctx,
      documentId,
      "verificationFlag"
    );
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.transaction
    );
    await VerificationService.flag(
      verification,
      document,
      user,
      reason,
      VerificationService.actorFromContext(ctx)
    );

    ctx.body = {
      data: await presentVerification(verification, document, user),
    };
  }
);

router.post(
  "verifications.periods",
  auth(),
  validate(T.VerificationsPeriodsSchema),
  async (ctx: Context<T.VerificationsPeriodsReq>) => {
    const { collectionId } = ctx.input.body;
    const { user } = ctx.auth;

    if (collectionId) {
      const collection = await Collection.findByPk(collectionId, {
        userId: user.id,
        rejectOnEmpty: true,
      });
      authorize(user, "read", collection);
    }

    ctx.body = {
      data: await VerificationService.getPeriod(
        user.teamId,
        collectionId ?? null
      ),
    };
  }
);

router.post(
  "verifications.setPeriod",
  auth(),
  validate(T.VerificationsSetPeriodSchema),
  transaction(),
  async (ctx: Context<T.VerificationsSetPeriodReq>) => {
    const { documentId, collectionId, months } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;
    const actor = VerificationService.actorFromContext(ctx);

    if (documentId) {
      const document = await loadEligibleDocument(
        ctx,
        documentId,
        "verificationAssign"
      );
      const verification = await VerificationService.lockForDocument(
        document,
        transaction
      );
      await VerificationService.setDocumentPeriod(verification, months, actor);

      ctx.body = {
        data: await presentVerification(verification, document, user),
      };
      return;
    }

    if (collectionId) {
      const collection = await Collection.findByPk(collectionId, {
        userId: user.id,
        transaction,
        rejectOnEmpty: true,
      });
      authorize(user, "update", collection);
      if (collection.isPersonal) {
        throw ValidationError(
          "Documents in personal collections cannot be verified"
        );
      }

      ctx.body = {
        data: await VerificationService.setPeriod(collection.id, months, actor),
      };
      return;
    }

    if (!user.isAdmin) {
      throw AuthorizationError("Admin role required");
    }

    ctx.body = {
      data: await VerificationService.setPeriod(null, months, actor),
    };
  }
);

/**
 * Loads a document for a write, checks the actor may take the action, and
 * rejects documents that cannot be owned or verified.
 *
 * @param ctx the API context.
 * @param documentId the document to load.
 * @param ability the policy ability the actor needs on the document.
 * @returns the document, loaded with the actor's memberships.
 * @throws AuthorizationError if the actor lacks the ability.
 * @throws ValidationError if the document is not eligible.
 */
async function loadEligibleDocument(
  ctx: Context,
  documentId: string,
  ability:
    | "read"
    | "verificationAssign"
    | "verificationClaim"
    | "verificationFlag"
): Promise<Document> {
  const { user } = ctx.auth;
  const document = await Document.findByPk(documentId, {
    userId: user.id,
    transaction: ctx.transaction,
    rejectOnEmpty: true,
  });
  authorize(user, ability, document);

  if (!(await VerificationRules.isEligible(document))) {
    throw ValidationError(
      "Only published documents in shared collections can be owned and verified"
    );
  }

  return document;
}

export default router;
