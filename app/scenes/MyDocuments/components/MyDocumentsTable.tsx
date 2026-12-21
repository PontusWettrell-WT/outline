import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import { VerificationStatus } from "../../../../plugins/verification/shared/types";
import type {
  MyDocumentItem,
  MyDocumentOwnership,
} from "../../../../plugins/verification/shared/types";
import Text from "~/components/Text";
import Time from "~/components/Time";
import { StatusPill } from "./StatusPill";

const ALL = "all";

interface Props {
  /** Every document the user owns. */
  items: MyDocumentItem[];
}

/**
 * The "All my documents" table with a status filter.
 *
 * @param props the component props.
 * @returns the filter and table.
 */
export function MyDocumentsTable({ items }: Props) {
  const { t } = useTranslation();
  const [filter, setFilter] = React.useState<string>(ALL);

  const handleFilterChange = React.useCallback(
    (ev: React.ChangeEvent<HTMLSelectElement>) => setFilter(ev.target.value),
    []
  );

  const visible = React.useMemo(
    () =>
      filter === ALL ? items : items.filter((item) => item.status === filter),
    [items, filter]
  );

  return (
    <>
      <Filter>
        <label htmlFor="my-documents-status">{t("Status")}</label>
        <select
          id="my-documents-status"
          value={filter}
          onChange={handleFilterChange}
        >
          <option value={ALL}>{t("All")}</option>
          <option value={VerificationStatus.Verified}>{t("Verified")}</option>
          <option value={VerificationStatus.Unverified}>
            {t("Unverified")}
          </option>
          <option value={VerificationStatus.Outdated}>{t("Outdated")}</option>
        </select>
      </Filter>
      <Table>
        <thead>
          <tr>
            <th>{t("Title")}</th>
            <th>{t("Collection")}</th>
            <th>{t("Status")}</th>
            <th>{t("Ownership")}</th>
            <th>{t("Verified / Valid until")}</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((item) => (
            <DocumentRow key={item.documentId} item={item} />
          ))}
        </tbody>
      </Table>
      {!visible.length ? (
        <Text as="p" type="secondary">
          {t("No documents match this filter.")}
        </Text>
      ) : null}
    </>
  );
}

interface RowProps {
  item: MyDocumentItem;
}

const DocumentRow = React.memo(function DocumentRow({ item }: RowProps) {
  return (
    <tr>
      <td>
        <Link to={item.url}>{item.title}</Link>
      </td>
      <td>{item.collectionName}</td>
      <td>
        <StatusPill status={item.status} />
      </td>
      <td>
        <OwnershipLabel ownership={item.ownership} />
      </td>
      <td>
        {item.verifiedAt ? <Time dateTime={item.verifiedAt} addSuffix /> : null}
        {item.verifiedAt && item.validUntil ? " / " : null}
        {item.validUntil ? <Time dateTime={item.validUntil} /> : null}
      </td>
    </tr>
  );
});

const OwnershipLabel = ({ ownership }: { ownership: MyDocumentOwnership }) => {
  const { t } = useTranslation();

  if (ownership.kind === "group") {
    return <>{ownership.name}</>;
  }
  if (ownership.kind === "backup") {
    return <>{t("Backup: {{ name }}", { name: ownership.name })}</>;
  }

  return <>{t("You")}</>;
};

const Filter = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 14px;
  color: ${s("textSecondary")};
`;

const Table = styled.table`
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;

  th {
    text-align: left;
    font-weight: 500;
    color: ${s("textTertiary")};
  }

  th,
  td {
    padding: 8px 12px 8px 0;
    border-bottom: 1px solid ${s("divider")};
  }
`;
