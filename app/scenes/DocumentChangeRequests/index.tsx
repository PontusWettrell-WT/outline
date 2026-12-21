import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import { ChangeRequestStatus } from "../../../plugins/verification/shared/changeRequests";
import type { ChangeRequestListItem } from "../../../plugins/verification/shared/changeRequests";
import { StatusPill } from "~/components/ChangeRequests/StatusPill";
import Heading from "~/components/Heading";
import LoadingIndicator from "~/components/LoadingIndicator";
import Scene from "~/components/Scene";
import Subheading from "~/components/Subheading";
import Text from "~/components/Text";
import Time from "~/components/Time";
import useStores from "~/hooks/useStores";
import { client } from "~/utils/ApiClient";
import { changeRequestPath } from "~/utils/routeHelpers";

const PAGE_SIZE = 100;

const OPEN_STATUSES: ChangeRequestStatus[] = [
  ChangeRequestStatus.Open,
  ChangeRequestStatus.NeedsRebase,
];

/**
 * The change requests of one document: those awaiting a decision, then the
 * history of the rest.
 *
 * @returns the scene.
 */
function DocumentChangeRequestsScene() {
  const { t } = useTranslation();
  const { documents } = useStores();
  const { documentSlug } = useParams<{ documentSlug: string }>();
  const [documentTitle, setDocumentTitle] = React.useState<string>();
  const [requests, setRequests] = React.useState<ChangeRequestListItem[]>();
  const [error, setError] = React.useState<Error>();

  React.useEffect(() => {
    let cancelled = false;
    setRequests(undefined);
    setError(undefined);

    (async () => {
      const document = await documents.fetch(documentSlug);
      const all: ChangeRequestListItem[] = [];
      // The route is paginated: read every page.
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const res = await client.post<{ data: ChangeRequestListItem[] }>(
          "/changeRequests.list",
          { documentId: document.id, offset, limit: PAGE_SIZE }
        );
        all.push(...res.data);
        if (res.data.length < PAGE_SIZE) {
          break;
        }
      }
      if (!cancelled) {
        setDocumentTitle(document.title);
        setRequests(all);
      }
    })().catch((err) => {
      if (!cancelled) {
        setError(err instanceof Error ? err : new Error(String(err)));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [documents, documentSlug]);

  const title = t("Change requests");

  if (error) {
    return (
      <Scene title={title}>
        <Text type="danger">{error.message}</Text>
      </Scene>
    );
  }

  if (!requests) {
    return (
      <Scene title={title}>
        <LoadingIndicator />
      </Scene>
    );
  }

  const open = requests.filter((item) => OPEN_STATUSES.includes(item.status));
  const history = requests.filter(
    (item) => !OPEN_STATUSES.includes(item.status)
  );

  return (
    <Scene title={title}>
      <Heading>{documentTitle ? `${title}: ${documentTitle}` : title}</Heading>
      <Subheading>{t("Open")}</Subheading>
      <RequestList items={open} />
      <Subheading>{t("History")}</Subheading>
      <RequestList items={history} />
    </Scene>
  );
}

function RequestList({ items }: { items: ChangeRequestListItem[] }) {
  const { t } = useTranslation();

  if (!items.length) {
    return (
      <Text as="p" type="secondary">
        {t("No change requests")}
      </Text>
    );
  }

  return (
    <List>
      {items.map((item) => (
        <Row key={item.id}>
          <RowLink to={changeRequestPath(item.id)}>
            <Summary>{item.summary ?? item.title}</Summary>
            <Meta>
              {item.author.name}
              {" · "}
              <StatusPill status={item.status} />
              {" · "}
              <Time
                dateTime={
                  item.statusChangedAt ?? item.submittedAt ?? item.createdAt
                }
                addSuffix
              />
            </Meta>
          </RowLink>
        </Row>
      ))}
    </List>
  );
}

const List = styled.ul`
  list-style: none;
  margin: 0 0 24px;
  padding: 0;
`;

const Row = styled.li`
  border-bottom: 1px solid ${s("divider")};
`;

const RowLink = styled(Link)`
  display: block;
  padding: 10px 0;
  color: ${s("text")};
`;

const Summary = styled.div`
  font-weight: 500;
`;

const Meta = styled.div`
  font-size: 13px;
  color: ${s("textTertiary")};
`;

export default observer(DocumentChangeRequestsScene);
