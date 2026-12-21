import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import CodeWordBreak from "@shared/editor/extensions/CodeWordBreak";
import Diff from "@shared/editor/extensions/Diff";
import { ChangesetHelper } from "@shared/editor/lib/ChangesetHelper";
import { richExtensions, withComments } from "@shared/editor/nodes";
import type { ProsemirrorData } from "@shared/types";
import Editor from "~/components/Editor";

type Version = { title: string; content: ProsemirrorData };

type Props = {
  before: Version;
  after: Version;
};

/**
 * Shows what a proposal changes: the title change, if any, and the content
 * with the differences highlighted, as the revision history does.
 */
function ProposalDiff({ before, after }: Props) {
  const { t } = useTranslation();

  const extensions = React.useMemo(
    () => [
      CodeWordBreak,
      ...withComments(richExtensions),
      new Diff({
        changes: ChangesetHelper.getChangeset(after.content, before.content)
          ?.changes,
      }),
    ],
    [after.content, before.content]
  );

  // The editor builds its extensions once, so remount it when they change.
  const editorKey = React.useMemo(
    () => JSON.stringify([before.content, after.content]),
    [before.content, after.content]
  );

  return (
    <div>
      {before.title !== after.title && (
        <TitleChange>
          {t("Title")}: <del>{before.title}</del> → {after.title}
        </TitleChange>
      )}
      <Editor
        key={editorKey}
        defaultValue={after.content}
        extensions={extensions}
        readOnly
      />
    </div>
  );
}

const TitleChange = styled.p`
  font-weight: 500;
  margin: 0 0 16px;

  del {
    color: ${(props) => props.theme.textTertiary};
  }
`;

export default ProposalDiff;
