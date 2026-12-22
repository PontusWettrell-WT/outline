import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import Team from "./Team";
import IdModel from "./base/IdModel";

/** A cached public Slack channel, synced by the companion service. */
@Table({
  tableName: "slack_channels",
  modelName: "slack_channel",
  paranoid: false,
})
class SlackChannel extends IdModel<
  InferAttributes<SlackChannel>,
  Partial<InferCreationAttributes<SlackChannel>>
> {
  @Column(DataType.STRING)
  channelId: string;

  @Column(DataType.STRING)
  name: string;

  @Column(DataType.DATE)
  syncedAt: Date;

  // associations

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;
}

export default SlackChannel;
