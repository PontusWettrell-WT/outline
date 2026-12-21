import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import styled, { css } from "styled-components";
import { s } from "@shared/styles";
import { VerificationStatus } from "../../../plugins/verification/shared/types";
import { openChangeRequestsLabel } from "~/components/ChangeRequests/openChangeRequestsLabel";
import type Document from "~/models/Document";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import { documentChangeRequestsPath } from "~/utils/routeHelpers";
import { useVerification } from "./useVerification";
import { VerificationPopover } from "./VerificationPopover";

interface Props {
  /** The document to show verification status for. */
  document: Document;
}

/**
 * A status pill next to the document meta line. Clicking it opens a popover
 * with details and actions. Renders nothing for documents that cannot be
 * verified.
 *
 * @param props the component props.
 * @returns the badge, or null when the document is not eligible.
 */
export const VerificationBadge = observer(function VerificationBadge({
  document,
}: Props) {
  const { t } = useTranslation();
  const { info, perform } = useVerification(document);
  const [open, setOpen] = React.useState(false);

  const handleClose = React.useCallback(() => setOpen(false), []);

  if (!info || !info.eligible) {
    return null;
  }

  const label =
    info.status === VerificationStatus.Verified
      ? t("Verified")
      : info.status === VerificationStatus.Outdated
        ? t("Outdated")
        : t("Unverified");

  return (
    <Wrapper>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger>
          <Pill
            $status={info.status}
            aria-label={t("Verification status: {{ status }}", {
              status: label,
            })}
          >
            {label}
          </Pill>
        </PopoverTrigger>
        <PopoverContent
          width={340}
          aria-label={t("Verification details")}
          align="start"
        >
          <VerificationPopover
            info={info}
            perform={perform}
            onDone={handleClose}
          />
        </PopoverContent>
      </Popover>
      <Owner>
        {info.owner
          ? `· ${t("Owner: {{ name }}", { name: info.owner.name })}`
          : `· ${t("No owner")}`}
      </Owner>
      {info.openChangeRequestCount > 0 ? (
        <Owner>
          {"· "}
          <Link to={documentChangeRequestsPath(document)}>
            {openChangeRequestsLabel(t, info.openChangeRequestCount)}
          </Link>
        </Owner>
      ) : null}
    </Wrapper>
  );
});

/**
 * The background and text colours of a status pill, shared by every place that
 * shows a Verification Status.
 *
 * @param status the verification status to colour.
 * @returns the styled-components CSS for the pill colours.
 */
export const statusColors = (status: VerificationStatus) => css`
  background: ${(props) =>
    status === VerificationStatus.Verified
      ? props.theme.success
      : status === VerificationStatus.Outdated
        ? props.theme.danger
        : props.theme.divider};
  color: ${(props) =>
    status === VerificationStatus.Verified
      ? "#06301b"
      : status === VerificationStatus.Outdated
        ? "#ffffff"
        : props.theme.textSecondary};
`;

const Wrapper = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  margin: -12px 0 12px;
  font-size: 14px;
  color: ${s("textTertiary")};
`;

const Pill = styled.button<{ $status: VerificationStatus }>`
  border: 0;
  margin: 0;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  cursor: var(--pointer);

  ${(props) => statusColors(props.$status)}
`;

const Owner = styled.span`
  white-space: nowrap;
`;
