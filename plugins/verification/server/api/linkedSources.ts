import Router from "@koa/router";
import { Op, Sequelize } from "sequelize";
import type { Transaction } from "sequelize";
import {
  AuthorizationError,
  NotFoundError,
  ValidationError,
} from "@server/errors";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  Collection,
  Document,
  LinkedSource,
  SlackChannel,
} from "@server/models";
import { authorize } from "@server/policies";
import type { Context } from "@server/types";
import { LinkedSourceKind } from "../../shared/types";
import type { SlackChannelItem } from "../../shared/types";
import { effectiveChannels } from "../linkedSources";
import * as T from "./linkedSourcesSchema";

const router = new Router();

const kind = LinkedSourceKind.SlackChannel;
const MaxChannelResults = 50;

/**
 * Loads and authorizes the target of a request, which is either a collection
 * or a document.
 *
 * @param ctx the request context.
 * @param action the policy action required on the target.
 * @param transaction an optional transaction to read within.
 * @returns the collection or document, and the collection a document is in.
 */
export async function loadTarget(
  ctx: Context<{ body: { collectionId?: string; documentId?: string } }>,
  action: "read" | "update",
  tx?: Transaction
) {
  const { collectionId, documentId } = ctx.input.body;
  const { user } = ctx.auth;

  if (documentId) {
    const document = await Document.findByPk(documentId, {
      userId: user.id,
      transaction: tx,
      rejectOnEmpty: true,
    });
    if (document.teamId !== user.teamId) {
      throw NotFoundError("Document not found");
    }
    authorize(user, action, document);
    return { document, collection: null };
  }

  const collection = await Collection.findByPk(collectionId!, {
    userId: user.id,
    transaction: tx,
    rejectOnEmpty: true,
  });
  if (collection.teamId !== user.teamId) {
    throw NotFoundError("Collection not found");
  }
  authorize(user, action === "read" ? "readDocument" : "update", collection);
  return { document: null, collection };
}

router.post(
  "linkedSources.list",
  auth(),
  validate(T.LinkedSourcesListSchema),
  async (ctx: Context<T.LinkedSourcesListReq>) => {
    if (ctx.auth.user.isGuest) {
      throw AuthorizationError("Guests cannot list linked sources");
    }
    const { document, collection } = await loadTarget(ctx, "read");

    if (document) {
      ctx.body = { data: await effectiveChannels(document) };
      return;
    }

    const rows = await LinkedSource.findAll({
      where: { collectionId: collection!.id, kind, excluded: false },
      order: [["name", "ASC"]],
    });
    ctx.body = {
      data: rows.map((row) => ({
        channelId: row.externalId,
        name: row.name,
        source: "collection" as const,
      })),
    };
  }
);

router.post(
  "linkedSources.create",
  auth(),
  validate(T.LinkedSourcesCreateSchema),
  transaction(),
  async (ctx: Context<T.LinkedSourcesCreateReq>) => {
    const { channelId } = ctx.input.body;
    const { user } = ctx.auth;
    const tx = ctx.transaction;
    const { document, collection } = await loadTarget(ctx, "update", tx);

    const channel = await SlackChannel.findOne({
      where: { teamId: user.teamId, channelId },
      transaction: tx,
    });
    if (!channel) {
      throw ValidationError("Unknown Slack channel");
    }

    if (document) {
      const [inherited, own] = await Promise.all([
        document.collectionId
          ? LinkedSource.findOne({
              where: {
                collectionId: document.collectionId,
                kind,
                externalId: channelId,
                excluded: false,
              },
              transaction: tx,
            })
          : null,
        LinkedSource.findOne({
          where: { documentId: document.id, kind, externalId: channelId },
          transaction: tx,
        }),
      ]);

      if (inherited) {
        if (!own?.excluded) {
          throw ValidationError("Already linked on the collection");
        }
        await own.destroy({ transaction: tx });
      } else if (own) {
        if (own.excluded) {
          // The collection no longer has the channel, so turn the stale
          // exclusion into a plain document link.
          await own.update({ excluded: false }, { transaction: tx });
        }
      } else {
        await LinkedSource.create(
          {
            teamId: user.teamId,
            documentId: document.id,
            kind,
            externalId: channelId,
            name: channel.name,
            createdById: user.id,
          },
          { transaction: tx }
        );
      }

      ctx.body = { data: await effectiveChannels(document, tx) };
      return;
    }

    await LinkedSource.findOrCreate({
      where: { collectionId: collection!.id, kind, externalId: channelId },
      defaults: {
        teamId: user.teamId,
        name: channel.name,
        createdById: user.id,
      },
      transaction: tx,
    });

    ctx.body = { data: await listCollection(collection!.id, tx) };
  }
);

router.post(
  "linkedSources.delete",
  auth(),
  validate(T.LinkedSourcesDeleteSchema),
  transaction(),
  async (ctx: Context<T.LinkedSourcesDeleteReq>) => {
    const { channelId } = ctx.input.body;
    const { user } = ctx.auth;
    const tx = ctx.transaction;
    const { document, collection } = await loadTarget(ctx, "update", tx);

    if (!document) {
      await LinkedSource.destroy({
        where: { collectionId: collection!.id, kind, externalId: channelId },
        transaction: tx,
      });
      ctx.body = { data: await listCollection(collection!.id, tx) };
      return;
    }

    const inherited = document.collectionId
      ? await LinkedSource.findOne({
          where: {
            collectionId: document.collectionId,
            kind,
            externalId: channelId,
            excluded: false,
          },
          transaction: tx,
        })
      : null;

    if (inherited) {
      const [own, created] = await LinkedSource.findOrCreate({
        where: { documentId: document.id, kind, externalId: channelId },
        defaults: {
          teamId: user.teamId,
          name: inherited.name,
          excluded: true,
          createdById: user.id,
        },
        transaction: tx,
      });
      if (!created && !own.excluded) {
        // The document also linked the channel itself; turn that link into
        // an exclusion so the inherited channel is left out too.
        await own.update({ excluded: true }, { transaction: tx });
      }
    } else {
      await LinkedSource.destroy({
        where: { documentId: document.id, kind, externalId: channelId },
        transaction: tx,
      });
    }

    ctx.body = { data: await effectiveChannels(document, tx) };
  }
);

async function listCollection(collectionId: string, tx?: Transaction) {
  const rows = await LinkedSource.findAll({
    where: { collectionId, kind, excluded: false },
    order: [["name", "ASC"]],
    transaction: tx,
  });
  return rows.map((row) => ({
    channelId: row.externalId,
    name: row.name,
    source: "collection" as const,
  }));
}

router.post(
  "slackChannels.list",
  auth(),
  validate(T.SlackChannelsListSchema),
  async (ctx: Context<T.SlackChannelsListReq>) => {
    const { query } = ctx.input.body;
    const { user } = ctx.auth;

    if (user.isGuest) {
      throw AuthorizationError("Guests cannot list Slack channels");
    }

    const escaped = query?.replace(/[\\%_]/g, "\\$&");
    const channels = await SlackChannel.findAll({
      where: {
        teamId: user.teamId,
        ...(escaped
          ? {
              [Op.and]: Sequelize.where(
                Sequelize.fn("lower", Sequelize.col("name")),
                { [Op.like]: `${escaped.toLowerCase()}%` }
              ),
            }
          : {}),
      },
      order: [[Sequelize.fn("lower", Sequelize.col("name")), "ASC"]],
      limit: MaxChannelResults,
    });

    const data: SlackChannelItem[] = channels.map((channel) => ({
      channelId: channel.channelId,
      name: channel.name,
    }));
    ctx.body = { data };
  }
);

export default router;
