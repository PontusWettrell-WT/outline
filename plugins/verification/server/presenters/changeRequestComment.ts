import { User } from "@server/models";
import type { ChangeRequestComment } from "@server/models";
import type { ChangeRequestCommentItem } from "../../shared/changeRequests";

/**
 * Presents a comment on a change request.
 *
 * @param comment the comment.
 * @returns the comment item, with the commenter's id and name.
 */
export async function presentChangeRequestComment(
  comment: ChangeRequestComment,
): Promise<ChangeRequestCommentItem> {
  const user =
    comment.user ?? (await User.findByPk(comment.userId, { paranoid: false }));

  return {
    id: comment.id,
    text: comment.text,
    createdAt: comment.createdAt.toISOString(),
    user: { id: comment.userId, name: user?.name ?? "" },
  };
}
