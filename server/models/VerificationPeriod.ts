import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BeforeSave,
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import {
  MaxVerificationPeriodMonths,
  MinVerificationPeriodMonths,
} from "plugins/verification/shared/types";
import { ValidationError } from "@server/errors";
import Collection from "./Collection";
import Team from "./Team";
import IdModel from "./base/IdModel";

/**
 * A verification period, in whole months. The row with a null collectionId is
 * the workspace default, other rows override it for a single collection.
 */
@Table({ tableName: "verification_periods", modelName: "verification_period" })
class VerificationPeriod extends IdModel<
  InferAttributes<VerificationPeriod>,
  Partial<InferCreationAttributes<VerificationPeriod>>
> {
  @Column(DataType.INTEGER)
  months: number;

  // associations

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;

  @BelongsTo(() => Collection, "collectionId")
  collection?: Collection | null;

  @ForeignKey(() => Collection)
  @Column(DataType.UUID)
  collectionId: string | null;

  // hooks

  @BeforeSave
  static validatePeriod(model: VerificationPeriod) {
    if (
      !Number.isInteger(model.months) ||
      model.months < MinVerificationPeriodMonths ||
      model.months > MaxVerificationPeriodMonths
    ) {
      throw ValidationError(
        `months must be between ${MinVerificationPeriodMonths} and ${MaxVerificationPeriodMonths}`
      );
    }
  }
}

export default VerificationPeriod;
