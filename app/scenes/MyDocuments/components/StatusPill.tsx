import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { VerificationStatus } from "../../../../plugins/verification/shared/types";
import { statusColors } from "~/components/Verification/VerificationBadge";

interface Props {
  /** The status to show. */
  status: VerificationStatus;
}

/**
 * A small coloured label with a Verification Status.
 *
 * @param props the component props.
 * @returns the pill.
 */
export function StatusPill({ status }: Props) {
  const { t } = useTranslation();
  const label =
    status === VerificationStatus.Verified
      ? t("Verified")
      : status === VerificationStatus.Outdated
        ? t("Outdated")
        : t("Unverified");

  return <Pill $status={status}>{label}</Pill>;
}

const Pill = styled.span<{ $status: VerificationStatus }>`
  display: inline-block;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;

  ${(props) => statusColors(props.$status)}
`;
