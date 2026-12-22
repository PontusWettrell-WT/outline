import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import type { LinkedSourceKind } from "plugins/verification/shared/types";
import Collection from "./Collection";
import Document from "./Document";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";

/**
 * An external source, such as a Slack channel, linked to a collection or to a
 * single document. A document row with `excluded` set opts the document out of
 * a source it would otherwise inherit from its collection.
 */
@Table({
  tableName: "linked_sources",
  modelName: "linked_source",
  paranoid: false,
})
class LinkedSource extends IdModel<
  InferAttributes<LinkedSource>,
  Partial<InferCreationAttributes<LinkedSource>>
> {
  @Column(DataType.STRING)
  kind: LinkedSourceKind;

  @Column(DataType.STRING)
  externalId: string;

  @Column(DataType.STRING)
  name: string;

  @Default(false)
  @Column(DataType.BOOLEAN)
  excluded: boolean;

  // associations

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;

  @BelongsTo(() => Collection, "collectionId")
  collection: Collection | null;

  @ForeignKey(() => Collection)
  @Column(DataType.UUID)
  collectionId: string | null;

  @BelongsTo(() => Document, "documentId")
  document: Document | null;

  @ForeignKey(() => Document)
  @Column(DataType.UUID)
  documentId: string | null;

  @BelongsTo(() => User, "createdById")
  createdBy: User;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  createdById: string;
}

export default LinkedSource;
