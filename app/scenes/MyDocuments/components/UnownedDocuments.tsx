import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { UnownedDocumentItem } from "../../../../plugins/verification/shared/types";
import Button from "~/components/Button";
import { openChangeRequestsLabel } from "~/components/ChangeRequests/openChangeRequestsLabel";
import Text from "~/components/Text";
import Time from "~/components/Time";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import { useVerification } from "~/components/Verification/useVerification";
import type { VerificationRoute } from "~/components/Verification/useVerification";
import { AssignSection } from "~/components/Verification/VerificationPopover";
import { client } from "~/utils/ApiClient";

const PAGE_SIZE = 100;

interface Props {
  /** Called after a document has been given an owner. */
  onAssigned: () => void;
}

/**
 * The admin-only list of documents without an owner.
 *
 * @param props the component props.
 * @returns the list with a "Load more" button while more pages remain.
 */
export function UnownedDocuments({ onAssigned }: Props) {
  const { t } = useTranslation();
  const [items, setItems] = React.useState<UnownedDocumentItem[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const offset = React.useRef(0);

  const loadMore = React.useCallback(async () => {
    try {
      const res = await client.post<{ data: UnownedDocumentItem[] }>(
        "/verifications.unowned",
        { offset: offset.current, limit: PAGE_SIZE },
      );
      offset.current += res.data.length;
      setItems((prev) => [...prev, ...res.data]);
      setHasMore(res.data.length === PAGE_SIZE);
      setLoaded(true);
      setFailed(false);
    } catch (err) {
      setFailed(true);
      toast.error(err instanceof Error ? err.message : t("Request failed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void loadMore();
  }, [loadMore]);

  const handleLoadMore = React.useCallback(() => {
    setLoading(true);
    setFailed(false);
    void loadMore();
  }, [loadMore]);

  const handleAssigned = React.useCallback(
    (documentId: string) => {
      offset.current = Math.max(0, offset.current - 1);
      setItems((prev) => prev.filter((i) => i.documentId !== documentId));
      onAssigned();
    },
    [onAssigned],
  );

  return (
    <>
      {failed && !loaded ? (
        <>
          <Text as="p" type="secondary">
            {t("Could not load unowned documents.")}
          </Text>
          <Button onClick={handleLoadMore} disabled={loading} neutral>
            {t("Try again")}
          </Button>
        </>
      ) : null}
      {loaded && !items.length ? (
        <Text as="p" type="secondary">
          {t("There are no unowned documents.")}
        </Text>
      ) : null}
      <List>
        {items.map((item) => (
          <UnownedRow
            key={item.documentId}
            item={item}
            onAssigned={handleAssigned}
          />
        ))}
      </List>
      {hasMore ? (
        <Button onClick={handleLoadMore} disabled={loading} neutral>
          {t("Load more")}
        </Button>
      ) : null}
    </>
  );
}

interface RowProps {
  item: UnownedDocumentItem;
  onAssigned: (documentId: string) => void;
}

const UnownedRow = React.memo(function UnownedRow({
  item,
  onAssigned,
}: RowProps) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);

  return (
    <Row>
      <Main>
        <Link to={item.url}>{item.title}</Link>
        <Text as="p" type="tertiary" size="small">
          {item.collectionName}
          {item.unownedAt ? (
            <>
              {" · "}
              {t("No owner since")} <Time dateTime={item.unownedAt} addSuffix />
            </>
          ) : null}
          {item.openChangeRequestCount > 0 ? (
            <>
              {" · "}
              {openChangeRequestsLabel(t, item.openChangeRequestCount)}
            </>
          ) : null}
        </Text>
      </Main>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger>
          <Button
            aria-label={t("Assign an owner to {{ title }}", {
              title: item.title,
            })}
            neutral
          >
            {t("Assign")}
          </Button>
        </PopoverTrigger>
        <PopoverContent width={340} aria-label={t("Assign owner")} align="end">
          <AssignContent documentId={item.documentId} onAssigned={onAssigned} />
        </PopoverContent>
      </Popover>
    </Row>
  );
});

interface AssignContentProps {
  documentId: string;
  onAssigned: (documentId: string) => void;
}

const AssignContent = observer(function AssignContent({
  documentId,
  onAssigned,
}: AssignContentProps) {
  const { t } = useTranslation();
  const document = React.useMemo(
    () => ({ id: documentId, updatedAt: "" }),
    [documentId],
  );
  const { info, perform } = useVerification(document);
  const [busy, setBusy] = React.useState(false);
  const hasOwner = !!info?.owner;

  const run = React.useCallback(
    async (route: VerificationRoute, body: Record<string, unknown>) => {
      setBusy(true);
      try {
        await perform(route, body);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("Request failed"));
      } finally {
        setBusy(false);
      }
    },
    [perform, t],
  );

  // The row leaves the list once an owner has been set.
  React.useEffect(() => {
    if (hasOwner) {
      onAssigned(documentId);
    }
  }, [hasOwner, onAssigned, documentId]);

  if (!info) {
    return null;
  }

  return <AssignSection info={info} run={run} busy={busy} />;
});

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
`;

const Main = styled.div`
  flex: 1;
  min-width: 0;

  & > p {
    margin: 2px 0 0;
  }
`;
