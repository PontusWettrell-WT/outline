import Router from "@koa/router";
import { AuthorizationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { MaintenanceSetting } from "@server/models";
import type { Context } from "@server/types";
import { maintenanceModeInfo } from "../maintenanceModes";
import { loadTarget } from "./linkedSources";
import * as T from "./maintenanceModesSchema";

const router = new Router();

router.post(
  "maintenanceModes.info",
  auth(),
  validate(T.MaintenanceModesInfoSchema),
  async (ctx: Context<T.MaintenanceModesInfoReq>) => {
    if (ctx.auth.user.isGuest) {
      throw AuthorizationError("Guests cannot read maintenance modes");
    }
    const { document, collection } = await loadTarget(ctx, "read");
    ctx.body = {
      data: await maintenanceModeInfo({
        document: document ?? undefined,
        collectionId: collection?.id,
      }),
    };
  }
);

router.post(
  "maintenanceModes.set",
  auth(),
  validate(T.MaintenanceModesSetSchema),
  transaction(),
  async (ctx: Context<T.MaintenanceModesSetReq>) => {
    const { mode } = ctx.input.body;
    const { user } = ctx.auth;
    const tx = ctx.transaction;
    if (user.isGuest) {
      throw AuthorizationError("Guests cannot set maintenance modes");
    }
    const { document, collection } = await loadTarget(ctx, "update", tx);

    const where = document
      ? { documentId: document.id }
      : { collectionId: collection!.id };

    if (mode === null) {
      await MaintenanceSetting.destroy({ where, transaction: tx });
    } else {
      const [row, created] = await MaintenanceSetting.findOrCreate({
        where,
        defaults: { teamId: user.teamId, mode },
        transaction: tx,
      });
      if (!created && row.mode !== mode) {
        await row.update({ mode }, { transaction: tx });
      }
    }

    ctx.body = {
      data: await maintenanceModeInfo(
        { document: document ?? undefined, collectionId: collection?.id },
        tx
      ),
    };
  }
);

export default router;
