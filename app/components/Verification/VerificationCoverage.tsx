import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import { Separator } from "~/components/HeaderMeta";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import { statusColors } from "./VerificationBadge";
import { useVerificationCoverage } from "./useVerificationCoverage";
import { VerificationStatus } from "../../../plugins/verification/shared/types";

interface Props {
  /** The collection to show coverage for. */
  collectionId?: string;
  /** The document whose child pages to show coverage for. */
  documentId?: string;
  /** Render a meta separator before the coverage line. */
  leadingSeparator?: boolean;
}

/**
 * A "6 of 8 pages verified · 75%" line with a progress bar. Clicking it lists
 * the pages that are not verified yet. Renders nothing while loading, on
 * failure, or when there are no pages to count.
 *
 * @param props the component props.
 * @returns the coverage line, or null.
 */
export function VerificationCoverage({
  collectionId,
  documentId,
  leadingSeparator,
}: Props) {
  const { t } = useTranslation();
  const { coverage } = useVerificationCoverage(
    collectionId ? { collectionId } : { documentId: documentId ?? "" }
  );

  if (!coverage || coverage.total === 0) {
    return null;
  }

  const percent = Math.floor((coverage.verified * 100) / coverage.total);
  const remaining = coverage.notVerifiedCount - coverage.notVerified.length;
  const label = `${t("{{ verified }} of {{ total }} pages verified", {
    verified: coverage.verified,
    total: coverage.total,
  })} · ${t("{{ percent }}%", { percent })}`;

  return (
    <>
      {leadingSeparator ? <Separator /> : null}
      <Popover>
        <PopoverTrigger>
          <Trigger type="button">
            <span>{label}</span>
            <Track
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label={label}
            >
              <Fill style={{ width: `${percent}%` }} />
            </Track>
          </Trigger>
        </PopoverTrigger>
        <PopoverContent
          width={320}
          aria-label={t("Not verified yet")}
          align="start"
        >
          {coverage.notVerifiedCount === 0 ? (
            <AllVerified>{t("All pages are verified")}</AllVerified>
          ) : (
            <>
              <Heading>{t("Not verified yet")}</Heading>
              <List>
                {coverage.notVerified.map((item) => (
                  <Row key={item.id}>
                    <Link to={item.url}>{item.title}</Link>
                    <Status $status={item.status}>
                      {item.status === VerificationStatus.Outdated
                        ? t("Outdated")
                        : t("Unverified")}
                    </Status>
                  </Row>
                ))}
              </List>
              {remaining > 0 ? (
                <More>{t("and {{ count }} more", { count: remaining })}</More>
              ) : null}
            </>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}

const Trigger = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 0;
  margin: 0;
  padding: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: var(--pointer);

  &:hover {
    text-decoration: underline;
  }
`;

const Track = styled.span`
  display: inline-block;
  width: 60px;
  height: 4px;
  border-radius: 2px;
  overflow: hidden;
  background: ${s("divider")};
`;

const Fill = styled.span`
  display: block;
  height: 100%;
  background: ${s("accent")};
`;

const Heading = styled.div`
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
`;

const List = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
`;

const Row = styled.li`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 0;
  font-size: 14px;
`;

const Status = styled.span<{ $status: VerificationStatus }>`
  flex-shrink: 0;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;

  ${(props) => statusColors(props.$status)}
`;

const AllVerified = styled.div`
  font-size: 14px;
  color: ${s("textSecondary")};
`;

const More = styled.div`
  margin-top: 4px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;
