import type {
  InferAttributes,
  InferCreationAttributes,
  Transaction,
} from "sequelize";
import {
  BeforeSave,
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  Length,
  Table,
} from "sequelize-typescript";
import {
  MaxVerificationPeriodMonths,
  MinVerificationPeriodMonths,
  VerificationStatus,
} from "plugins/verification/shared/types";
import type { OutdatedReasonKind } from "plugins/verification/shared/types";
import { ValidationError } from "@server/errors";
import Document from "./Document";
import Group from "./Group";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";

/**
 * Ownership and verification state for a document. Rows are created lazily on
 * the first write, a document without a row is unowned and unverified.
 */
@Table({
  tableName: "document_verifications",
  modelName: "document_verification",
  paranoid: false,
})
class DocumentVerification extends IdModel<
  InferAttributes<DocumentVerification>,
  Partial<InferCreationAttributes<DocumentVerification>>
> {
  @Default(VerificationStatus.Unverified)
  @Column(DataType.STRING)
  status: VerificationStatus;

  @Column(DataType.DATE)
  verifiedAt: Date | null;

  @Column(DataType.STRING)
  verifiedHash: string | null;

  @Column(DataType.DATE)
  outdatedAt: Date | null;

  @Column(DataType.STRING)
  outdatedReasonKind: OutdatedReasonKind | null;

  @Length({
    max: 1000,
    msg: `outdatedReasonText must be 1000 characters or less`,
  })
  @Column(DataType.TEXT)
  outdatedReasonText: string | null;

  @Column(DataType.DATE)
  unownedAt: Date | null;

  @Column(DataType.INTEGER)
  periodMonths: number | null;

  // getters

  /** Whether a user or a group currently owns the document. */
  get isOwned(): boolean {
    return !!(this.ownerUserId || this.ownerGroupId);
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

  @BelongsTo(() => User, "ownerUserId")
  ownerUser: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  ownerUserId: string | null;

  @BelongsTo(() => Group, "ownerGroupId")
  ownerGroup: Group | null;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  ownerGroupId: string | null;

  @BelongsTo(() => Group, "backupGroupId")
  backupGroup: Group | null;

  @ForeignKey(() => Group)
  @Column(DataType.UUID)
  backupGroupId: string | null;

  @BelongsTo(() => User, "verifiedById")
  verifiedBy: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  verifiedById: string | null;

  @BelongsTo(() => User, "outdatedById")
  outdatedBy: User | null;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  outdatedById: string | null;

  // hooks

  @BeforeSave
  static validateState(model: DocumentVerification) {
    if (model.ownerUserId && model.ownerGroupId) {
      throw ValidationError(
        "A document can have either a user or a group as owner, not both"
      );
    }

    if (
      model.periodMonths !== null &&
      model.periodMonths !== undefined &&
      (!Number.isInteger(model.periodMonths) ||
        model.periodMonths < MinVerificationPeriodMonths ||
        model.periodMonths > MaxVerificationPeriodMonths)
    ) {
      throw ValidationError(
        `periodMonths must be between ${MinVerificationPeriodMonths} and ${MaxVerificationPeriodMonths}`
      );
    }
  }

  // static methods

  /**
   * Finds the verification row for a document, or builds an unsaved one with
   * default values when the document has none yet.
   *
   * @param document the document to find the verification state for.
   * @param options optional transaction to run the query in.
   * @returns the stored row, or an unsaved row with defaults.
   */
  static async findOrBuildForDocument(
    document: Document,
    options: { transaction?: Transaction } = {}
  ): Promise<DocumentVerification> {
    const [verification] = await this.findOrBuild({
      where: { documentId: document.id },
      defaults: {
        teamId: document.teamId,
        status: VerificationStatus.Unverified,
      },
      transaction: options.transaction,
    });
    return verification;
  }
}

export default DocumentVerification;
