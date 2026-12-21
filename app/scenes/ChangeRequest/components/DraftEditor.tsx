import * as React from "react";
import { useTranslation } from "react-i18next";
import { useHistory } from "react-router-dom";
import styled from "styled-components";
import { DocumentValidation } from "@shared/validations";
import type { ProsemirrorData } from "@shared/types";
import type { ChangeRequestItem } from "../../../../plugins/verification/shared/changeRequests";
import Button from "~/components/Button";
import ProposalDiff from "~/components/ChangeRequests/ProposalDiff";
import type { PerformChangeRequestAction } from "~/components/ChangeRequests/useChangeRequest";
import Editor from "~/components/Editor";
import Flex from "~/components/Flex";
import Heading from "~/components/Heading";
import Input from "~/components/Input";
import Text from "~/components/Text";
import { changeRequestPath } from "~/utils/routeHelpers";

/** How long to wait after the last edit before saving. */
const AUTOSAVE_DELAY = 1000;

type Props = {
  request: ChangeRequestItem;
  perform: PerformChangeRequestAction;
  /** Whether the last action failed because the document changed. */
  conflict: boolean;
};

/**
 * Edits a Draft change request: a title, a summary and the proposed content.
 * The editor is not connected to the live document and does not upload files.
 */
function DraftEditor({ request, perform, conflict }: Props) {
  const { t } = useTranslation();
  const history = useHistory();
  const [title, setTitle] = React.useState(request.title);
  const [summary, setSummary] = React.useState(request.summary ?? "");
  const [busy, setBusy] = React.useState(false);
  // Bumped after a rebase so the editor remounts with the rebased content.
  const [editorKey, setEditorKey] = React.useState(0);

  // The latest values, readable from the debounced save.
  const latest = React.useRef<{
    title: string;
    summary: string;
    content: ProsemirrorData | undefined;
  }>({
    title: request.title,
    summary: request.summary ?? "",
    content: undefined,
  });
  const dirty = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const performRef = React.useRef(perform);
  React.useEffect(() => {
    performRef.current = perform;
  }, [perform]);

  const save = React.useCallback(async () => {
    clearTimeout(timer.current);
    if (!dirty.current) {
      return true;
    }
    dirty.current = false;
    const { title: nextTitle, summary: nextSummary, content } = latest.current;
    const saved = await performRef.current("update", {
      ...(nextTitle.trim() ? { title: nextTitle } : {}),
      summary: nextSummary,
      ...(content ? { content } : {}),
    });
    if (!saved) {
      dirty.current = true;
    }
    return !!saved;
  }, []);

  const schedule = React.useCallback(() => {
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), AUTOSAVE_DELAY);
  }, [save]);

  // Save what is pending when leaving the page.
  React.useEffect(
    () => () => {
      if (dirty.current) {
        void save();
      }
    },
    [save]
  );

  const handleTitle = React.useCallback(
    (ev: React.ChangeEvent<HTMLInputElement>) => {
      latest.current.title = ev.target.value;
      setTitle(ev.target.value);
      schedule();
    },
    [schedule]
  );

  const handleSummary = React.useCallback(
    (ev: React.ChangeEvent<HTMLTextAreaElement>) => {
      latest.current.summary = ev.target.value;
      setSummary(ev.target.value);
      schedule();
    },
    [schedule]
  );

  const handleContent = React.useCallback(
    (value: (asString?: boolean, trim?: boolean) => unknown) => {
      latest.current.content = value(false) as ProsemirrorData;
      schedule();
    },
    [schedule]
  );

  const handleSubmit = React.useCallback(async () => {
    setBusy(true);
    try {
      if (!(await save())) {
        return;
      }
      const submitted = await perform("submit");
      if (submitted) {
        history.replace(changeRequestPath(request.id));
      }
    } finally {
      setBusy(false);
    }
  }, [save, perform, history, request.id]);

  const handleUpdate = React.useCallback(async () => {
    setBusy(true);
    // No save while rebasing, it would land on the new base.
    clearTimeout(timer.current);
    try {
      const rebased = await perform("rebase");
      if (rebased) {
        // Edits made before the rebase are against the old base: drop them.
        clearTimeout(timer.current);
        dirty.current = false;
        latest.current = {
          title: rebased.title,
          summary: latest.current.summary,
          content: undefined,
        };
        setTitle(rebased.title);
        setEditorKey((key) => key + 1);
      } else if (dirty.current) {
        // The rebase failed: the pending edit is still saved.
        schedule();
      }
    } finally {
      setBusy(false);
    }
  }, [perform, schedule]);

  const handleWithdraw = React.useCallback(async () => {
    setBusy(true);
    clearTimeout(timer.current);
    dirty.current = false;
    try {
      // A withdrawn Draft is deleted, so success may return no request.
      if ((await perform("withdraw")) !== undefined) {
        history.push(request.documentUrl);
      }
    } finally {
      setBusy(false);
    }
  }, [perform, history, request.documentUrl]);

  const previous = request.previousProposal;
  // The submit was refused, or the server already knows the document changed.
  const documentChanged = conflict || request.abilities.rebase;

  return (
    <Flex column gap={16}>
      <Heading>{t("Propose a change")}</Heading>
      {previous && (
        <section>
          <Heading as="h2">{t("Your earlier proposal")}</Heading>
          <ProposalDiff
            before={{
              title: previous.baseTitle,
              content: previous.baseContent,
            }}
            after={{ title: previous.title, content: previous.content }}
          />
        </section>
      )}
      {documentChanged && (
        <Banner role="alert">
          <Text as="span">
            {t("The document changed while you were writing")}
          </Text>
          <Button onClick={handleUpdate} disabled={busy} neutral>
            {t("Update")}
          </Button>
        </Banner>
      )}
      <Input
        label={t("Title")}
        value={title}
        maxLength={DocumentValidation.maxTitleLength}
        onChange={handleTitle}
      />
      <Input
        label={t("Summary")}
        type="textarea"
        value={summary}
        maxLength={1000}
        rows={3}
        onChange={handleSummary}
      />
      <Editor
        key={editorKey}
        defaultValue={request.content}
        onChange={handleContent}
        // No `id` and no `uploadFile`: the editor neither loads nor saves the
        // live document, and pasting or dropping new images does not upload.
        uploadFile={undefined}
      />
      <Flex gap={8}>
        <Button onClick={handleSubmit} disabled={busy || !summary.trim()}>
          {t("Submit")}
        </Button>
        <Button onClick={handleWithdraw} disabled={busy} neutral>
          {t("Withdraw")}
        </Button>
      </Flex>
    </Flex>
  );
}

const Banner = styled(Flex).attrs({ align: "center", gap: 12 })`
  padding: 8px 12px;
  border-radius: 4px;
  background: ${(props) => props.theme.warning};
  color: ${(props) => props.theme.white};
`;

export default DraftEditor;
