import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { ChangeRequestCommentItem } from "../../../../plugins/verification/shared/changeRequests";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import Subheading from "~/components/Subheading";
import Text from "~/components/Text";
import Time from "~/components/Time";
import { client } from "~/utils/ApiClient";

/** The longest comment the server accepts. */
const MAX_COMMENT_LENGTH = 2000;
const PAGE_SIZE = 100;

type Props = {
  /** The ID of the change request. */
  changeRequestId: string;
  /** Whether the viewer may add a comment. */
  canComment: boolean;
};

/**
 * The discussion on a change request, oldest first, with a form to add to it.
 */
function CommentThread({ changeRequestId, canComment }: Props) {
  const { t } = useTranslation();
  const [comments, setComments] = React.useState<ChangeRequestCommentItem[]>();
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    const all: ChangeRequestCommentItem[] = [];
    // The route is paginated: read every page.
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const res = await client.post<{ data: ChangeRequestCommentItem[] }>(
        "/changeRequests.comments",
        { id: changeRequestId, offset, limit: PAGE_SIZE }
      );
      all.push(...res.data);
      if (res.data.length < PAGE_SIZE) {
        return all;
      }
    }
  }, [changeRequestId]);

  React.useEffect(() => {
    let cancelled = false;
    load()
      .then((all) => !cancelled && setComments(all))
      .catch((err) => {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const handleChange = React.useCallback(
    (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setText(ev.target.value),
    []
  );

  const handleSubmit = React.useCallback(
    async (ev: React.FormEvent) => {
      ev.preventDefault();
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      setBusy(true);
      try {
        await client.post("/changeRequests.comment", {
          id: changeRequestId,
          text: trimmed,
        });
        setText("");
        setComments(await load());
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [text, changeRequestId, load]
  );

  return (
    <section>
      <Subheading>{t("Comments")}</Subheading>
      {comments?.map((comment) => (
        <Comment key={comment.id}>
          <Text as="p" type="secondary" size="small">
            {comment.user.name} ·{" "}
            <Time dateTime={comment.createdAt} addSuffix />
          </Text>
          <Body>{comment.text}</Body>
        </Comment>
      ))}
      {canComment && (
        <form onSubmit={handleSubmit}>
          <Input
            type="textarea"
            label={t("Add a comment")}
            value={text}
            onChange={handleChange}
            maxLength={MAX_COMMENT_LENGTH}
            rows={3}
          />
          <Flex justify="flex-end">
            <Button type="submit" disabled={busy || !text.trim()}>
              {t("Comment")}
            </Button>
          </Flex>
        </form>
      )}
    </section>
  );
}

const Comment = styled.div`
  padding: 8px 0;
  border-bottom: 1px solid ${s("divider")};

  & > p {
    margin: 0 0 4px;
  }
`;

const Body = styled(Text).attrs({ as: "p" })`
  white-space: pre-wrap;
`;

export default CommentThread;
