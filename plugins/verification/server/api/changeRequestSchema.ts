import { z } from "zod";
import { DocumentValidation } from "@shared/validations";
import { BaseSchema } from "@server/routes/api/schema";
import { ChangeRequestStatus } from "../../shared/changeRequests";

export const ChangeRequestsCreateSchema = BaseSchema.extend({
  body: z.object({
    /** The document to propose a change to. */
    documentId: z.uuid(),
  }),
});

export type ChangeRequestsCreateReq = z.infer<
  typeof ChangeRequestsCreateSchema
>;

export const ChangeRequestsInfoSchema = BaseSchema.extend({
  body: z.object({
    /** The change request to read. */
    id: z.uuid(),
  }),
});

export type ChangeRequestsInfoReq = z.infer<typeof ChangeRequestsInfoSchema>;

export const ChangeRequestsListSchema = BaseSchema.extend({
  body: z.object({
    /** The document to list change requests of. */
    documentId: z.uuid(),

    /** Only include requests in these statuses. */
    statuses: z.array(z.enum(ChangeRequestStatus)).min(1).optional(),
  }),
});

export type ChangeRequestsListReq = z.infer<typeof ChangeRequestsListSchema>;

export const ChangeRequestsUpdateSchema = BaseSchema.extend({
  body: z.object({
    /** The Draft to change. */
    id: z.uuid(),

    /** The proposed document title. */
    title: z
      .string()
      .trim()
      .min(1, { error: "The title is required" })
      .max(DocumentValidation.maxTitleLength, {
        error: `The title must be ${DocumentValidation.maxTitleLength} characters or less`,
      })
      .optional(),

    /** The proposed document content, as ProseMirror JSON. */
    content: z.looseObject({ type: z.literal("doc") }).optional(),

    /** Why the change is proposed. */
    summary: z
      .string()
      .trim()
      .max(1000, { error: "The summary must be 1000 characters or less" })
      .optional(),
  }),
});

export type ChangeRequestsUpdateReq = z.infer<
  typeof ChangeRequestsUpdateSchema
>;

export const ChangeRequestsSubmitSchema = BaseSchema.extend({
  body: z.object({
    /** The Draft to submit. */
    id: z.uuid(),
  }),
});

export type ChangeRequestsSubmitReq = z.infer<
  typeof ChangeRequestsSubmitSchema
>;

export const ChangeRequestsWithdrawSchema = BaseSchema.extend({
  body: z.object({
    /** The request to withdraw. */
    id: z.uuid(),
  }),
});

export type ChangeRequestsWithdrawReq = z.infer<
  typeof ChangeRequestsWithdrawSchema
>;

export const ChangeRequestsRebaseSchema = BaseSchema.extend({
  body: z.object({
    /** The request to update to the current document. */
    id: z.uuid(),
  }),
});

export type ChangeRequestsRebaseReq = z.infer<
  typeof ChangeRequestsRebaseSchema
>;

export const ChangeRequestsCommentSchema = BaseSchema.extend({
  body: z.object({
    /** The request to comment on. */
    id: z.uuid(),

    /** The comment. */
    text: z
      .string()
      .trim()
      .min(1, { error: "The comment is required" })
      .max(2000, { error: "The comment must be 2000 characters or less" }),
  }),
});

export type ChangeRequestsCommentReq = z.infer<
  typeof ChangeRequestsCommentSchema
>;

export const ChangeRequestsCommentsSchema = BaseSchema.extend({
  body: z.object({
    /** The request to list comments of. */
    id: z.uuid(),
  }),
});

export type ChangeRequestsCommentsReq = z.infer<
  typeof ChangeRequestsCommentsSchema
>;

export const ChangeRequestsAcceptSchema = BaseSchema.extend({
  body: z.object({
    /** The request to accept. */
    id: z.uuid(),

    /** The `proposalHash` of the request as the owner reviewed it. */
    proposalHash: z.string().min(1),
  }),
});

export type ChangeRequestsAcceptReq = z.infer<
  typeof ChangeRequestsAcceptSchema
>;

export const ChangeRequestsRejectSchema = BaseSchema.extend({
  body: z.object({
    /** The request to reject. */
    id: z.uuid(),

    /** Why the request is rejected. */
    reason: z
      .string()
      .trim()
      .min(1, { error: "A reason is required" })
      .max(1000, { error: "The reason must be 1000 characters or less" }),
  }),
});

export type ChangeRequestsRejectReq = z.infer<
  typeof ChangeRequestsRejectSchema
>;

const ServiceTitle = z
  .string()
  .trim()
  .min(1, { error: "The title is required" })
  .max(DocumentValidation.maxTitleLength, {
    error: `The title must be ${DocumentValidation.maxTitleLength} characters or less`,
  });

const ServiceSummary = z
  .string()
  .trim()
  .min(1, { error: "A summary is required" })
  .max(1000, { error: "The summary must be 1000 characters or less" });

const ConflictText = (field: string, max: number) =>
  z
    .string()
    .min(1, { error: `The ${field} is required` })
    .max(max, { error: `The ${field} must be ${max} characters or less` });

const ServiceConflicts = z
  .array(
    z.object({
      channelId: ConflictText("channelId", 100),
      channelName: ConflictText("channelName", 100),
      messageTs: ConflictText("messageTs", 100),
      messageText: ConflictText("messageText", 4000),
      permalink: ConflictText("permalink", 2000),
      explanation: ConflictText("explanation", 2000),
      pageQuote: ConflictText("pageQuote", 2000),
    })
  )
  .min(1, { error: "At least one conflict is required" })
  .max(20, { error: "At most 20 conflicts are allowed" });

export const ChangeRequestsServiceDocumentSchema = BaseSchema.extend({
  body: z.object({
    /** The document to read. */
    documentId: z.uuid(),
  }),
});

export type ChangeRequestsServiceDocumentReq = z.infer<
  typeof ChangeRequestsServiceDocumentSchema
>;

export const ChangeRequestsServiceCreateSchema = BaseSchema.extend({
  body: z.object({
    /** The document to propose a change to. */
    documentId: z.uuid(),

    /** The name of the agent proposing the change. */
    serviceName: z
      .string()
      .trim()
      .min(1, { error: "The service name is required" })
      .max(50, { error: "The service name must be 50 characters or less" }),

    /** The proposed document title. */
    title: ServiceTitle,

    /** The proposed document text, as markdown. */
    text: z.string(),

    /** Why the change is proposed. */
    summary: ServiceSummary,

    /** The `hash` of the document the proposal is based on. */
    baseHash: z.string().min(1),

    /** The Slack messages the proposal fixes. */
    conflicts: ServiceConflicts,
  }),
});

export type ChangeRequestsServiceCreateReq = z.infer<
  typeof ChangeRequestsServiceCreateSchema
>;

export const ChangeRequestsServiceUpdateSchema = BaseSchema.extend({
  body: z.object({
    /** The request to replace the proposal of. */
    id: z.uuid(),

    /** The proposed document title. */
    title: ServiceTitle,

    /** The proposed document text, as markdown. */
    text: z.string(),

    /** Why the change is proposed. */
    summary: ServiceSummary,

    /** The `hash` of the document the proposal is based on. */
    baseHash: z.string().min(1),

    /** The Slack messages the proposal fixes. */
    conflicts: ServiceConflicts,
  }),
});

export type ChangeRequestsServiceUpdateReq = z.infer<
  typeof ChangeRequestsServiceUpdateSchema
>;

export const ChangeRequestsServiceWithdrawSchema = BaseSchema.extend({
  body: z.object({
    /** The request to withdraw. */
    id: z.uuid(),
  }),
});

export type ChangeRequestsServiceWithdrawReq = z.infer<
  typeof ChangeRequestsServiceWithdrawSchema
>;

export const ChangeRequestsServiceRebaseDueSchema = BaseSchema.extend({
  body: z.object({}),
});

export type ChangeRequestsServiceRebaseDueReq = z.infer<
  typeof ChangeRequestsServiceRebaseDueSchema
>;
