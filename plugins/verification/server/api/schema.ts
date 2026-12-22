import { z } from "zod";
import { BaseSchema } from "@server/routes/api/schema";
import {
  MaxVerificationPeriodMonths,
  MinVerificationPeriodMonths,
  OutdatedReasonKind,
} from "../../shared/types";

export const VerificationsInfoSchema = BaseSchema.extend({
  body: z.object({
    /** The document to read the verification state of. */
    documentId: z.uuid(),
  }),
});

export type VerificationsInfoReq = z.infer<typeof VerificationsInfoSchema>;

export const VerificationsAssignSchema = BaseSchema.extend({
  body: z
    .object({
      /** The document to assign owners on. */
      documentId: z.uuid(),

      /** The user to make the owner, null removes a user owner. */
      ownerUserId: z.uuid().nullish(),

      /** The group to make the owner, null removes a group owner. */
      ownerGroupId: z.uuid().nullish(),

      /** The group to make the Backup Owner, null removes it. */
      backupGroupId: z.uuid().nullish(),
    })
    .refine((body) => !(body.ownerUserId && body.ownerGroupId), {
      error: "A document can have either a user or a group as owner, not both",
    }),
});

export type VerificationsAssignReq = z.infer<typeof VerificationsAssignSchema>;

export const VerificationsClaimSchema = BaseSchema.extend({
  body: z.object({
    /** The document to claim. */
    documentId: z.uuid(),

    /** A group the actor belongs to, to claim the document for. */
    groupId: z.uuid().optional(),
  }),
});

export type VerificationsClaimReq = z.infer<typeof VerificationsClaimSchema>;

export const VerificationsVerifySchema = BaseSchema.extend({
  body: z.object({
    /** The document to verify. */
    documentId: z.uuid(),
  }),
});

export type VerificationsVerifyReq = z.infer<typeof VerificationsVerifySchema>;

export const VerificationsFlagSchema = BaseSchema.extend({
  body: z.object({
    /** The document to flag as outdated. */
    documentId: z.uuid(),

    /** Why the document is believed to be wrong. */
    reason: z
      .string()
      .trim()
      .min(1, { error: "A reason is required" })
      .max(1000, { error: "The reason must be 1000 characters or less" }),
  }),
});

export type VerificationsFlagReq = z.infer<typeof VerificationsFlagSchema>;

export const VerificationsSetPeriodSchema = BaseSchema.extend({
  body: z
    .object({
      /** The document to set the period override on. */
      documentId: z.uuid().optional(),

      /** The collection to set the period override on. */
      collectionId: z.uuid().optional(),

      /** The period in whole months, null removes the override. */
      months: z
        .number()
        .int()
        .min(MinVerificationPeriodMonths)
        .max(MaxVerificationPeriodMonths)
        .nullable(),
    })
    .refine((body) => !(body.documentId && body.collectionId), {
      error: "Give either a documentId or a collectionId, not both",
    }),
});

export type VerificationsSetPeriodReq = z.infer<
  typeof VerificationsSetPeriodSchema
>;

export const VerificationsPeriodsSchema = BaseSchema.extend({
  body: z.object({
    /** The collection to read the period of, omit for the workspace. */
    collectionId: z.uuid().optional(),
  }),
});

export type VerificationsPeriodsReq = z.infer<
  typeof VerificationsPeriodsSchema
>;

export const VerificationsServiceExpiredSchema = BaseSchema.extend({
  body: z.object({}),
});

export type VerificationsServiceExpiredReq = z.infer<
  typeof VerificationsServiceExpiredSchema
>;

export const VerificationsServiceChangedSchema = BaseSchema.extend({
  body: z.object({
    /** Only include changes made at or after this time. */
    since: z.iso.datetime({ offset: true }),

    /** Which kind of change to list. */
    kind: z.enum(["outdated", "unowned"]),
  }),
});

export type VerificationsServiceChangedReq = z.infer<
  typeof VerificationsServiceChangedSchema
>;

export const VerificationsServiceInfoSchema = BaseSchema.extend({
  body: z.object({
    /** The document to read the service item of. */
    documentId: z.uuid(),
  }),
});

export type VerificationsServiceInfoReq = z.infer<
  typeof VerificationsServiceInfoSchema
>;

export const VerificationsServiceChangeRequestSchema = BaseSchema.extend({
  body: z.object({
    /** The change request the event is about. */
    changeRequestId: z.uuid(),

    /** The event to find the people to notify for. */
    event: z.enum([
      "changeRequests.create",
      "changeRequests.accept",
      "changeRequests.reject",
      "changeRequests.needs_rebase",
      "changeRequests.withdraw",
      "changeRequests.comment",
    ]),

    /** The comment, for `changeRequests.comment`. */
    commentId: z.uuid().optional(),
  }),
});

export type VerificationsServiceChangeRequestReq = z.infer<
  typeof VerificationsServiceChangeRequestSchema
>;

export const VerificationsServiceAdminsSchema = BaseSchema.extend({
  body: z.object({}),
});

export type VerificationsServiceAdminsReq = z.infer<
  typeof VerificationsServiceAdminsSchema
>;

export const VerificationsMarkOutdatedSchema = BaseSchema.extend({
  body: z
    .object({
      /** The document to mark as Outdated. */
      documentId: z.uuid(),

      /** Why the document is Outdated, a service can only give these. */
      reasonKind: z.enum([
        OutdatedReasonKind.Expired,
        OutdatedReasonKind.Drift,
      ]),

      /** An optional explanation. */
      reasonText: z.string().trim().max(1000).optional(),

      /**
       * When given, the document is only marked if it is still Verified and
       * its content hash is this one.
       */
      expectedHash: z.string().length(64).optional(),

      /**
       * When given, the document is only marked if it is still Verified and
       * was last verified at this time, so a re-verify without an edit counts.
       */
      expectedVerifiedAt: z.iso.datetime({ offset: true }).optional(),
    })
    .strict(),
});

export type VerificationsMarkOutdatedReq = z.infer<
  typeof VerificationsMarkOutdatedSchema
>;

export const VerificationsMineSchema = BaseSchema.extend({
  body: z.object({}),
});

export type VerificationsMineReq = z.infer<typeof VerificationsMineSchema>;

export const VerificationsUnownedSchema = BaseSchema.extend({
  body: z.object({}),
});

export type VerificationsUnownedReq = z.infer<
  typeof VerificationsUnownedSchema
>;

export const VerificationsCoverageSchema = BaseSchema.extend({
  body: z
    .object({
      /** The collection to compute coverage for. */
      collectionId: z.uuid().optional(),

      /** The document to compute coverage below. */
      documentId: z.uuid().optional(),
    })
    .refine((body) => !!body.collectionId !== !!body.documentId, {
      error: "Provide either collectionId or documentId",
    }),
});

export type VerificationsCoverageReq = z.infer<
  typeof VerificationsCoverageSchema
>;

export const VerificationsServiceSyncSlackChannelsSchema = BaseSchema.extend({
  body: z.object({
    /** The full list of public channels, replaces the cached list. */
    channels: z
      .array(
        z.object({
          channelId: z.string().min(1).max(100),
          name: z.string().min(1).max(200),
        })
      )
      .max(5000),
  }),
});

export type VerificationsServiceSyncSlackChannelsReq = z.infer<
  typeof VerificationsServiceSyncSlackChannelsSchema
>;

export const VerificationsServiceDriftDueSchema = BaseSchema.extend({
  body: z.object({}),
});

export type VerificationsServiceDriftDueReq = z.infer<
  typeof VerificationsServiceDriftDueSchema
>;

export const VerificationsServiceRecordDriftCheckSchema = BaseSchema.extend({
  body: z.object({
    /** The document that was checked. */
    documentId: z.uuid(),

    /** When the check ran. */
    checkedAt: z.iso.datetime({ offset: true }),

    /** The new cursor of each channel that was read. */
    channelCursors: z.record(z.string(), z.string()),

    /** The outcome of the check. */
    result: z.enum(["no_conflict", "conflict"]),

    /** The conflict found, for a conflict result. */
    conflict: z
      .object({
        channelId: z.string(),
        messageTs: z.string(),
        permalink: z.string(),
        explanation: z.string().max(2000),
      })
      .optional(),
  }),
});

export type VerificationsServiceRecordDriftCheckReq = z.infer<
  typeof VerificationsServiceRecordDriftCheckSchema
>;
