import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  AttentionKind,
  ChangeRequestAttentionKind,
  OutdatedReasonKind,
} from "../../../../plugins/verification/shared/types";
import type {
  MyChangeRequestItem,
  MyDocumentItem,
} from "../../../../plugins/verification/shared/types";
import Button from "~/components/Button";
import { DriftReason } from "~/components/Verification/DriftReason";
import Text from "~/components/Text";
import Time from "~/components/Time";
import { changeRequestPath } from "~/utils/routeHelpers";
import { StatusPill } from "./StatusPill";

interface Props {
  /** The documents that need attention, in display order. */
  items: MyDocumentItem[];
  /** The change requests to review or update, shown before the documents. */
  changeRequests: MyChangeRequestItem[];
  /** The id of the document being verified, if any. */
  verifyingId: string | undefined;
  /** Called with a document id when its Verify button is clicked. */
  onVerify: (documentId: string) => void;
}

/**
 * The "Needs your attention" list.
 *
 * @param props the component props.
 * @returns the list, or an empty state.
 */
export function AttentionList({
  items,
  changeRequests,
  verifyingId,
  onVerify,
}: Props) {
  const { t } = useTranslation();

  if (!items.length && !changeRequests.length) {
    return (
      <Text as="p" type="secondary">
        {t("Nothing needs your attention.")}
      </Text>
    );
  }

  return (
    <List>
      {changeRequests.map((item) => (
        <ChangeRequestRow key={item.changeRequestId} item={item} />
      ))}
      {items.map((item) => (
        <AttentionRow
          key={item.documentId}
          item={item}
          verifying={verifyingId === item.documentId}
          onVerify={onVerify}
        />
      ))}
    </List>
  );
}

/**
 * The "Your change requests" list: the user's own open requests, waiting
 * for review.
 *
 * @param props the component props.
 * @param props.changeRequests the user's waiting requests, in display order.
 * @returns the list.
 */
export function YourChangeRequests({
  changeRequests,
}: {
  changeRequests: MyChangeRequestItem[];
}) {
  return (
    <List>
      {changeRequests.map((item) => (
        <ChangeRequestRow key={item.changeRequestId} item={item} />
      ))}
    </List>
  );
}

const ChangeRequestRow = React.memo(function ChangeRequestRow({
  item,
}: {
  item: MyChangeRequestItem;
}) {
  const { t } = useTranslation();
  const needsUpdate = item.kind === ChangeRequestAttentionKind.NeedsUpdate;
  const waiting = item.kind === ChangeRequestAttentionKind.Waiting;

  return (
    <Row>
      <Main>
        <Link to={changeRequestPath(item.changeRequestId)}>
          {item.documentTitle}
        </Link>
        <Text as="p" type="tertiary" size="small">
          {item.collectionName}
        </Text>
        <Text as="p" type="secondary" size="small">
          {waiting
            ? t("Waiting for review")
            : needsUpdate
              ? t("Change request needs an update")
              : t("Review change request")}
          {item.summary ? ` · ${item.summary}` : ""}
        </Text>
      </Main>
      <Button
        as={Link}
        to={changeRequestPath(item.changeRequestId)}
        aria-label={
          waiting
            ? t("View your change request to {{ title }}", {
                title: item.documentTitle,
              })
            : needsUpdate
              ? t("Update the change request to {{ title }}", {
                  title: item.documentTitle,
                })
              : t("Review the change request to {{ title }}", {
                  title: item.documentTitle,
                })
        }
        neutral={needsUpdate || waiting}
      >
        {waiting ? t("View") : needsUpdate ? t("Update") : t("Review")}
      </Button>
    </Row>
  );
});

interface RowProps {
  item: MyDocumentItem;
  verifying: boolean;
  onVerify: (documentId: string) => void;
}

const AttentionRow = React.memo(function AttentionRow({
  item,
  verifying,
  onVerify,
}: RowProps) {
  const { t } = useTranslation();
  const handleVerify = React.useCallback(
    () => onVerify(item.documentId),
    [onVerify, item.documentId]
  );

  return (
    <Row>
      <Main>
        <Link to={item.url}>{item.title}</Link>
        <Text as="p" type="tertiary" size="small">
          {item.collectionName}
        </Text>
        <Text as="p" type="secondary" size="small">
          <Reason item={item} />
        </Text>
      </Main>
      <StatusPill status={item.status} />
      <Button
        onClick={handleVerify}
        disabled={verifying}
        aria-label={t("Verify {{ title }}", { title: item.title })}
        neutral
      >
        {t("Verify")}
      </Button>
    </Row>
  );
});

const Reason = ({ item }: { item: MyDocumentItem }) => {
  const { t } = useTranslation();

  if (item.attention === AttentionKind.Expiring && item.validUntil) {
    return (
      <>
        {t("Expires")} <Time dateTime={item.validUntil} addSuffix />
      </>
    );
  }

  if (item.attention === AttentionKind.Unverified) {
    return <>{t("Not verified yet")}</>;
  }

  const reason = item.outdatedReason;
  if (reason?.kind === OutdatedReasonKind.Flag) {
    if (!reason.text && !reason.by) {
      return <>{t("Flagged as outdated")}</>;
    }

    return (
      <>
        {reason.text}
        {reason.text && reason.by ? " · " : ""}
        {reason.by
          ? t("Flagged by {{ name }}", { name: reason.by.name })
          : null}
      </>
    );
  }
  if (reason?.kind === OutdatedReasonKind.Drift) {
    return reason.text ? (
      <DriftReason text={reason.text} />
    ) : (
      <>{t("Linked sources have changed")}</>
    );
  }

  return <>{t("Verification expired")}</>;
};

const List = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
`;

const Row = styled.li`
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid ${s("divider")};

  & > :nth-child(2) {
    flex-shrink: 0;
  }
`;

const Main = styled.div`
  flex: 1;
  min-width: 0;

  & > p {
    margin: 2px 0 0;
  }
`;
