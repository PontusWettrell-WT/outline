import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import type { MaintenanceMode } from "plugins/verification/shared/types";
import Collection from "./Collection";
import Document from "./Document";
import Team from "./Team";
import IdModel from "./base/IdModel";

/**
 * The Maintenance mode of a collection or of a single document. A document
 * without a row follows its collection; without either it is manual.
 */
@Table({
  tableName: "maintenance_settings",
  modelName: "maintenance_setting",
  paranoid: false,
})
class MaintenanceSetting extends IdModel<
  InferAttributes<MaintenanceSetting>,
  Partial<InferCreationAttributes<MaintenanceSetting>>
> {
  @Column(DataType.STRING)
  mode: MaintenanceMode;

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
}

export default MaintenanceSetting;
