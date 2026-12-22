import * as React from "react";
import { useTranslation } from "react-i18next";

interface Props {
  /** The reason text, which may end with a Slack permalink. */
  text: string | null;
}

const SlackUrl = /^https:\/\/[a-z0-9-]+\.slack\.com\/\S*$/i;

/**
 * The text of a Drift reason, with any Slack permalink in it turned into a
 * "View in Slack" link. Other URLs are left as plain text.
 *
 * @param props the component props.
 * @returns the text, or null when there is no text.
 */
export function DriftReason({ text }: Props) {
  const { t } = useTranslation();

  if (!text) {
    return null;
  }

  const parts = text.split(/(https?:\/\/\S+)/g);
  return (
    <>
      {parts.map((part, index) =>
        SlackUrl.test(part) ? (
          <a key={index} href={part} target="_blank" rel="noopener noreferrer">
            {t("View in Slack")}
          </a>
        ) : (
          <React.Fragment key={index}>{part}</React.Fragment>
        )
      )}
    </>
  );
}
