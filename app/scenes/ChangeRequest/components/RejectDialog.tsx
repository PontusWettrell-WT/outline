import * as React from "react";
import { useTranslation } from "react-i18next";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";

/** The longest rejection reason the server accepts. */
const MAX_REASON_LENGTH = 1000;

type Props = {
  /** Rejects the request with the trimmed reason. */
  onReject: (reason: string) => Promise<void> | void;
  onCancel: () => void;
  busy: boolean;
};

/**
 * Asks the owner why a change request is rejected. Reject stays disabled
 * until there is a reason.
 */
function RejectDialog({ onReject, onCancel, busy }: Props) {
  const { t } = useTranslation();
  const [reason, setReason] = React.useState("");
  const trimmed = reason.trim();

  const handleChange = React.useCallback(
    (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setReason(ev.target.value),
    []
  );

  const handleSubmit = React.useCallback(
    (ev: React.FormEvent) => {
      ev.preventDefault();
      if (trimmed) {
        void onReject(trimmed);
      }
    },
    [onReject, trimmed]
  );

  return (
    <form onSubmit={handleSubmit} aria-label={t("Reject")}>
      <Input
        type="textarea"
        label={t("Reason for rejecting")}
        value={reason}
        onChange={handleChange}
        maxLength={MAX_REASON_LENGTH}
        rows={3}
        autoFocus
        required
      />
      <Flex gap={8} justify="flex-end">
        <Button type="button" neutral onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button type="submit" danger disabled={busy || !trimmed}>
          {t("Reject")}
        </Button>
      </Flex>
    </form>
  );
}

export default RejectDialog;
