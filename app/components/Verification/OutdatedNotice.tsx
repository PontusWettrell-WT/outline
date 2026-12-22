import { observer } from "mobx-react";
import { WarningIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { toast } from "sonner";
import { s } from "@shared/styles";
import {
  OutdatedReasonKind,
  VerificationStatus,
} from "../../../plugins/verification/shared/types";
import type Document from "~/models/Document";
import Button from "~/components/Button";
import { DeprecationNotice } from "~/components/DeprecationNotice";
import Flex from "~/components/Flex";
import { DriftReason } from "./DriftReason";
import { useVerification } from "./useVerification";

interface Props {
  /** The document to show the notice for. */
  document: Document;
}

/**
 * A red banner shown above the text of a document that is Outdated, with the
 * reason and a button to verify it again when the viewer is allowed to.
 *
 * @param props the component props.
 * @returns the banner, or null when the document is not Outdated.
 */
export const OutdatedNotice = observer(function OutdatedNotice({
  document,
}: Props) {
  const { t } = useTranslation();
  const { info, perform } = useVerification(document);
  const [busy, setBusy] = React.useState(false);

  const handleVerify = React.useCallback(async () => {
    setBusy(true);
    try {
      await perform("verify", {});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Request failed"));
    } finally {
      setBusy(false);
    }
  }, [perform, t]);

  if (!info || !info.eligible || info.status !== VerificationStatus.Outdated) {
    return null;
  }

  const reason = info.outdatedReason;
  let message = t("This document may be wrong.");

  if (reason?.kind === OutdatedReasonKind.Flag) {
    message = t(
      "This document may be wrong. {{name}} flagged it: “{{reason}}”",
      {
        name: reason.by?.name ?? t("Someone"),
        reason: reason.text ?? "",
      }
    );
  } else if (reason?.kind === OutdatedReasonKind.Expired) {
    message = t("This document may be wrong. Its verification period ran out.");
  } else if (reason?.kind === OutdatedReasonKind.Drift) {
    message = t("This document may be wrong. Its linked sources have changed.");
  }

  return (
    <div role="alert">
      <DangerNotice icon={<WarningIcon />}>
        <Flex align="center" gap={12} wrap>
          <span>{message}</span>
          {reason?.kind === OutdatedReasonKind.Drift && reason.text ? (
            <DriftLine>
              <DriftReason text={reason.text} />
            </DriftLine>
          ) : null}
          {info.abilities.verify ? (
            <Button neutral onClick={handleVerify} disabled={busy}>
              {t("Verify")}
            </Button>
          ) : null}
        </Flex>
      </DangerNotice>
    </div>
  );
});

const DriftLine = styled.span`
  a {
    color: ${s("white")};
    text-decoration: underline;
  }
`;

const DangerNotice = styled(DeprecationNotice)`
  background: ${s("danger")};
  color: ${s("white")};

  span {
    color: ${s("white")};
  }
`;
