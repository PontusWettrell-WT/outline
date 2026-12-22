import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  PrimaryKey,
  Table,
  UpdatedAt,
} from "sequelize-typescript";
import Document from "./Document";
import Team from "./Team";
import Model from "./base/Model";

/** The last drift check of a document against its linked sources. */
@Table({
  tableName: "drift_checks",
  modelName: "drift_check",
  paranoid: false,
})
class DriftCheck extends Model<
  InferAttributes<DriftCheck>,
  Partial<InferCreationAttributes<DriftCheck>>
> {
  @PrimaryKey
  @ForeignKey(() => Document)
  @Column(DataType.UUID)
  documentId: string;

  @Column(DataType.DATE)
  lastCheckedAt: Date;

  /** Per channel id, the Slack timestamp the next check reads from. */
  @Default({})
  @Column(DataType.JSONB)
  channelCursors: Record<string, string>;

  @Column(DataType.STRING)
  lastResult: string;

  @Column(DataType.JSONB)
  lastConflict: Record<string, unknown> | null;

  @CreatedAt
  createdAt: Date;

  @UpdatedAt
  updatedAt: Date;

  // associations

  @BelongsTo(() => Document, "documentId")
  document: Document;

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;
}

export default DriftCheck;
