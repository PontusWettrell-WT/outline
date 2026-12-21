import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { ChangeRequestStatus } from "../../../plugins/verification/shared/changeRequests";

/**
 * A small pill naming the status of a change request.
 *
 * @param props.status the status to show.
 * @returns the pill.
 */
export function StatusPill({ status }: { status: ChangeRequestStatus }) {
  const { t } = useTranslation();
  const labels: Record<ChangeRequestStatus, string> = {
    [ChangeRequestStatus.Draft]: t("Draft"),
    [ChangeRequestStatus.Open]: t("Open"),
    [ChangeRequestStatus.NeedsRebase]: t("Needs an update"),
    [ChangeRequestStatus.Accepted]: t("Accepted"),
    [ChangeRequestStatus.Rejected]: t("Rejected"),
    [ChangeRequestStatus.Withdrawn]: t("Withdrawn"),
  };
  return <Pill>{labels[status] ?? status}</Pill>;
}

const Pill = styled.span`
  display: inline-block;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  background: ${(props) => props.theme.divider};
  color: ${(props) => props.theme.textSecondary};
`;
