import { z } from "zod";
import { BaseSchema } from "@server/routes/api/schema";
import { MaintenanceMode } from "../../shared/types";

const exactlyOne = (body: { collectionId?: string; documentId?: string }) =>
  !!body.collectionId !== !!body.documentId;

const exactlyOneError = { error: "Provide either collectionId or documentId" };

export const MaintenanceModesInfoSchema = BaseSchema.extend({
  body: z
    .object({
      /** The collection to read the mode of. */
      collectionId: z.uuid().optional(),

      /** The document to read the mode of. */
      documentId: z.uuid().optional(),
    })
    .refine(exactlyOne, exactlyOneError),
});

export type MaintenanceModesInfoReq = z.infer<
  typeof MaintenanceModesInfoSchema
>;

export const MaintenanceModesSetSchema = BaseSchema.extend({
  body: z
    .object({
      /** The collection to set the mode of. */
      collectionId: z.uuid().optional(),

      /** The document to set the mode of. */
      documentId: z.uuid().optional(),

      /** The mode, or null for a document to follow its collection. */
      mode: z.enum(MaintenanceMode).nullable(),
    })
    .refine(exactlyOne, exactlyOneError)
    .refine((body) => body.mode !== null || !!body.documentId, {
      error: "A collection must have a mode",
    }),
});

export type MaintenanceModesSetReq = z.infer<typeof MaintenanceModesSetSchema>;
