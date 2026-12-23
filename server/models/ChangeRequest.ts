import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BeforeSave,
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  HasMany,
  Table,
} from "sequelize-typescript";
import { ChangeRequestStatus } from "plugins/verification/shared/changeRequests";
import type { ChangeRequestPreviousProposal } from "plugins/verification/shared/changeRequests";
import type { AgentConflict } from "plugins/verification/shared/types";
import type { ProsemirrorData } from "@shared/types";
import { DocumentValidation } from "@shared/validations";
import { ValidationError } from "@server/errors";
import ChangeRequestComment from "./ChangeRequestComment";
import Document from "./Document";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";

const MaxTextLength = 1000;

/**
 * A proposed edit to a document, with the document title and content it was
 * based on so that it can be diffed and checked for staleness.
 */
@Table({
  tableName: "change_requests",
  modelName: "change_request",
  paranoid: false,
})
class ChangeRequest extends IdModel<
  InferAttributes<ChangeRequest>,
  Partial<InferCreationAttributes<ChangeRequest>>
> {
  @Default(ChangeRequestStatus.Draft)
  @Column(DataType.STRING)
  status: ChangeRequestStatus;

  @Column(DataType.TEXT)
  summary: string | null;

  @Column(DataType.STRING)
  authorServiceName: string | null;

  @Column(DataType.STRING)
  baseTitle: string;

  @Column(DataType.JSONB)
  baseContent: ProsemirrorData;

  @Column(DataType.STRING)
  baseHash: string;

  @Column(DataType.STRING)
  title: string;

  @Column(DataType.JSONB)
  content: ProsemirrorData;

  @Column(DataType.JSONB)
  previousProposal: ChangeRequestPreviousProposal | null;

  /** The conflicts an agent's request fixes, null for a person's request. */
  @Column(DataType.JSONB)
  agentConflicts: AgentConflict[] | null;

  @Column(DataType.DATE)
  submittedAt: Date | null;

  @Column(DataType.DATE)
  statusChangedAt: Date | null;

  @Column(DataType.TEXT)
  rejectReason: string | null;

  // getters

  /** Whether the request was authored by a service rather than a person. */
  get isServiceAuthored(): boolean {
    return !!this.authorServiceName;
  }

  /** Whether the request has been submitted, that is, it was ever not a draft. */
  get isSubmitted(): boolean {
    return this.submittedAt !== null && this.submittedAt !== undefined;
  }

  // associations

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;

  @BelongsTo(() => Document, "documentId")
  document: Document;

  @ForeignKey(() => Document)
  @Column(DataType.UUID)
  documentId: string;

  @BelongsTo(() => User, "authorUserId")
  authorUser: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  authorUserId: string | null;

  @BelongsTo(() => User, "createdById")
  createdBy: User;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  createdById: string;

  @BelongsTo(() => User, "acceptedById")
  acceptedBy: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  acceptedById: string | null;

  @BelongsTo(() => User, "rejectedById")
  rejectedBy: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  rejectedById: string | null;

  @HasMany(() => ChangeRequestComment, "changeRequestId")
  comments: ChangeRequestComment[];

  // hooks

  @BeforeSave
  static validateState(model: ChangeRequest) {
    if (!!model.authorUserId === !!model.authorServiceName) {
      throw ValidationError(
        "A change request must have either a user or a service as author"
      );
    }

    if (model.summary && model.summary.length > MaxTextLength) {
      throw ValidationError(
        `summary must be ${MaxTextLength} characters or less`
      );
    }

    if (model.rejectReason && model.rejectReason.length > MaxTextLength) {
      throw ValidationError(
        `rejectReason must be ${MaxTextLength} characters or less`
      );
    }

    if (
      !model.title ||
      model.title.length > DocumentValidation.maxTitleLength
    ) {
      throw ValidationError(
        `title must be between 1 and ${DocumentValidation.maxTitleLength} characters`
      );
    }
  }
}

export default ChangeRequest;
