import * as React from "react";
import { useTranslation } from "react-i18next";
import { useHistory } from "react-router-dom";
import styled from "styled-components";
import { ChangeRequestStatus } from "../../../../plugins/verification/shared/changeRequests";
import type { ChangeRequestItem } from "../../../../plugins/verification/shared/changeRequests";
import Button from "~/components/Button";
import ProposalDiff from "~/components/ChangeRequests/ProposalDiff";
import { StatusPill } from "~/components/ChangeRequests/StatusPill";
import type { PerformChangeRequestAction } from "~/components/ChangeRequests/useChangeRequest";
import Flex from "~/components/Flex";
import Heading from "~/components/Heading";
import Text from "~/components/Text";
import Time from "~/components/Time";
import CommentThread from "./CommentThread";
import RejectDialog from "./RejectDialog";

type Props = {
  request: ChangeRequestItem;
  perform: PerformChangeRequestAction;
  /** Loads the request again, after a conflict. */
  reload: () => Promise<void> | void;
  /** The server's message when the last action conflicted. */
  conflictMessage: string | undefined;
};

/**
 * The review screen of a change request: the summary, the diff, what the
 * viewer can do about it, and the discussion.
 */
function Review({ request, perform, reload, conflictMessage }: Props) {
  const { t } = useTranslation();
  const history = useHistory();
  const [rejecting, setRejecting] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const { abilities } = request;

  const run = React.useCallback(
    async (action: () => Promise<ChangeRequestItem | null | undefined>) => {
      setBusy(true);
      try {
        return await action();
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleAccept = React.useCallback(async () => {
    // The hash is the one of the proposal that was reviewed on this screen.
    const accepted = await run(() =>
      perform("accept", { proposalHash: request.proposalHash })
    );
    if (accepted) {
      history.push(request.documentUrl);
    } else {
      // Refused or failed: show what is current.
      await reload();
    }
  }, [
    run,
    perform,
    request.proposalHash,
    request.documentUrl,
    history,
    reload,
  ]);

  const handleReject = React.useCallback(
    async (reason: string) => {
      if (await run(() => perform("reject", { reason }))) {
        setRejecting(false);
      }
    },
    [run, perform]
  );

  const handleWithdraw = React.useCallback(
    () => void run(() => perform("withdraw")),
    [run, perform]
  );
  const handleUpdate = React.useCallback(
    () => void run(() => perform("rebase")),
    [run, perform]
  );
  const handleStartReject = React.useCallback(() => setRejecting(true), []);
  const handleCancelReject = React.useCallback(() => setRejecting(false), []);

  const closedBy =
    request.status === ChangeRequestStatus.Accepted
      ? request.acceptedBy
      : request.status === ChangeRequestStatus.Rejected
        ? request.rejectedBy
        : null;
  const hasActions =
    abilities.accept ||
    abilities.reject ||
    abilities.withdraw ||
    abilities.rebase;

  return (
    <Flex column gap={16}>
      <Heading>{t("Review change request")}</Heading>
      <Flex align="center" gap={8} wrap>
        <StatusPill status={request.status} />
        <Text type="secondary" size="small">
          {request.author.name}
          {request.submittedAt && (
            <>
              {" · "}
              <Time dateTime={request.submittedAt} addSuffix />
            </>
          )}
        </Text>
      </Flex>
      {request.summary && <Text as="p">{request.summary}</Text>}

      {request.status === ChangeRequestStatus.NeedsRebase && (
        <Notice role="alert">
          {/* Only the author can update the request. */}
          {abilities.rebase
            ? t("The document changed since you proposed this")
            : t("The document changed since this was proposed")}
        </Notice>
      )}
      {conflictMessage && <Notice role="alert">{conflictMessage}</Notice>}
      {closedBy && (
        <Text as="p" type="secondary">
          {request.status === ChangeRequestStatus.Accepted
            ? t("Accepted by {{ name }}", { name: closedBy.name })
            : t("Rejected by {{ name }}", { name: closedBy.name })}
          {request.rejectReason ? `: ${request.rejectReason}` : ""}
        </Text>
      )}

      <ProposalDiff
        before={{ title: request.baseTitle, content: request.baseContent }}
        after={{ title: request.title, content: request.content }}
      />

      {rejecting ? (
        <RejectDialog
          onReject={handleReject}
          onCancel={handleCancelReject}
          busy={busy}
        />
      ) : (
        hasActions && (
          <Flex gap={8} wrap>
            {abilities.accept && (
              <Button onClick={handleAccept} disabled={busy}>
                {t("Accept")}
              </Button>
            )}
            {abilities.reject && (
              <Button onClick={handleStartReject} disabled={busy} danger>
                {t("Reject")}
              </Button>
            )}
            {abilities.rebase && (
              <Button onClick={handleUpdate} disabled={busy} neutral>
                {t("Update")}
              </Button>
            )}
            {abilities.withdraw && (
              <Button onClick={handleWithdraw} disabled={busy} neutral>
                {t("Withdraw")}
              </Button>
            )}
          </Flex>
        )
      )}

      {request.status !== ChangeRequestStatus.Draft && (
        <CommentThread
          changeRequestId={request.id}
          canComment={abilities.comment}
        />
      )}
    </Flex>
  );
}

const Notice = styled.div`
  padding: 8px 12px;
  border-radius: 4px;
  background: ${(props) => props.theme.warning};
  color: ${(props) => props.theme.white};
`;

export default Review;
