import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BeforeSave,
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import { ValidationError } from "@server/errors";
import ChangeRequest from "./ChangeRequest";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";

const MaxTextLength = 2000;

/** A comment in the discussion on a change request. */
@Table({
  tableName: "change_request_comments",
  modelName: "change_request_comment",
  paranoid: false,
})
class ChangeRequestComment extends IdModel<
  InferAttributes<ChangeRequestComment>,
  Partial<InferCreationAttributes<ChangeRequestComment>>
> {
  @Column(DataType.TEXT)
  text: string;

  // associations

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;

  @BelongsTo(() => ChangeRequest, "changeRequestId")
  changeRequest: ChangeRequest;

  @ForeignKey(() => ChangeRequest)
  @Column(DataType.UUID)
  changeRequestId: string;

  @BelongsTo(() => User, "userId")
  user: User;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  userId: string;

  // hooks

  @BeforeSave
  static validateText(model: ChangeRequestComment) {
    if (!model.text || model.text.length > MaxTextLength) {
      throw ValidationError(
        `text must be between 1 and ${MaxTextLength} characters`
      );
    }
  }
}

export default ChangeRequestComment;
