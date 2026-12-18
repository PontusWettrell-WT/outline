import Router from "@koa/router";
import { AuthorizationError, ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { Collection, Document, DocumentVerification } from "@server/models";
import { authorize } from "@server/policies";
import { AuthenticationType } from "@server/types";
import type { APIContext } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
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
  async (ctx: APIContext<T.VerificationsInfoReq>) => {
    const { documentId } = ctx.input.body;
    const { user } = ctx.state.auth;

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
  "verifications.assign",
  auth(),
  validate(T.VerificationsAssignSchema),
  transaction(),
  async (ctx: APIContext<T.VerificationsAssignReq>) => {
    const { documentId, ownerUserId, ownerGroupId, backupGroupId } =
      ctx.input.body;
    const { user } = ctx.state.auth;

    const document = await loadEligibleDocument(
      ctx,
      documentId,
      "verificationAssign"
    );
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.state.transaction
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
  async (ctx: APIContext<T.VerificationsClaimReq>) => {
    const { documentId, groupId } = ctx.input.body;
    const { user } = ctx.state.auth;

    const document = await loadEligibleDocument(
      ctx,
      documentId,
      "verificationClaim"
    );
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.state.transaction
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
  async (ctx: APIContext<T.VerificationsVerifyReq>) => {
    const { documentId } = ctx.input.body;
    const { user } = ctx.state.auth;

    const document = await loadEligibleDocument(ctx, documentId, "read");
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.state.transaction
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
  async (ctx: APIContext<T.VerificationsFlagReq>) => {
    const { documentId, reason } = ctx.input.body;
    const { user } = ctx.state.auth;

    const document = await loadEligibleDocument(
      ctx,
      documentId,
      "verificationFlag"
    );
    const verification = await VerificationService.lockForDocument(
      document,
      ctx.state.transaction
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
  async (ctx: APIContext<T.VerificationsPeriodsReq>) => {
    const { collectionId } = ctx.input.body;
    const { user } = ctx.state.auth;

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
  async (ctx: APIContext<T.VerificationsSetPeriodReq>) => {
    const { documentId, collectionId, months } = ctx.input.body;
    const { user } = ctx.state.auth;
    const { transaction } = ctx.state;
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
  ctx: APIContext,
  documentId: string,
  ability:
    | "read"
    | "verificationAssign"
    | "verificationClaim"
    | "verificationFlag"
): Promise<Document> {
  const { user } = ctx.state.auth;
  const document = await Document.findByPk(documentId, {
    userId: user.id,
    transaction: ctx.state.transaction,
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
