import { z } from "zod";
import { BaseSchema } from "@server/routes/api/schema";

const exactlyOne = (body: { collectionId?: string; documentId?: string }) =>
  !!body.collectionId !== !!body.documentId;

const exactlyOneError = { error: "Provide either collectionId or documentId" };

export const LinkedSourcesListSchema = BaseSchema.extend({
  body: z
    .object({
      /** The collection to list the linked channels of. */
      collectionId: z.uuid().optional(),

      /** The document to list the effective channels of. */
      documentId: z.uuid().optional(),
    })
    .refine(exactlyOne, exactlyOneError),
});

export type LinkedSourcesListReq = z.infer<typeof LinkedSourcesListSchema>;

export const LinkedSourcesCreateSchema = BaseSchema.extend({
  body: z
    .object({
      /** The collection to link the channel to. */
      collectionId: z.uuid().optional(),

      /** The document to link the channel to. */
      documentId: z.uuid().optional(),

      /** The Slack channel id. */
      channelId: z.string().trim().min(1).max(64),
    })
    .refine(exactlyOne, exactlyOneError),
});

export type LinkedSourcesCreateReq = z.infer<typeof LinkedSourcesCreateSchema>;

export const LinkedSourcesDeleteSchema = LinkedSourcesCreateSchema;

export type LinkedSourcesDeleteReq = LinkedSourcesCreateReq;

export const SlackChannelsListSchema = BaseSchema.extend({
  body: z.object({
    /** Only return channels whose name starts with this. */
    query: z.string().trim().max(100).optional(),
  }),
});

export type SlackChannelsListReq = z.infer<typeof SlackChannelsListSchema>;
