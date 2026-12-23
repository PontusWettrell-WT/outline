import { CloseIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { MaintenanceMode } from "../../../plugins/verification/shared/types";
import { useLinkedSources, useSlackChannels } from "./useLinkedSources";
import { useMaintenanceMode } from "./useMaintenanceMode";

interface Props {
  /** The collection whose linked channels to show. */
  collectionId?: string;
  /** The document whose linked channels to show. */
  documentId?: string;
  /** Whether the user can link and unlink channels. */
  canEdit: boolean;
}

/**
 * The Slack channels a collection or document is checked against, as chips.
 * People who can edit also get a search to link more channels and a button to
 * remove each one.
 *
 * @param props the component props.
 * @returns the panel.
 */
export function LinkedSourcesPanel({
  collectionId,
  documentId,
  canEdit,
}: Props) {
  const { t } = useTranslation();
  const { channels, error, saving, add, remove } = useLinkedSources(
    collectionId ? { collectionId } : { documentId: documentId ?? "" }
  );
  const [query, setQuery] = React.useState("");
  const isEmpty = channels?.length === 0;
  const lookup = useSlackChannels(query, canEdit);
  const maintenance = useMaintenanceMode(
    collectionId ? { collectionId } : { documentId }
  );
  const modeLabel = (mode: MaintenanceMode | null | undefined) =>
    mode === MaintenanceMode.SelfMaintained
      ? t("Self-maintained")
      : t("Manual");

  const info = maintenance.info;
  const maintenanceSection =
    info || maintenance.error ? (
      <Section>
        <SectionTitle>{t("Maintenance mode")}</SectionTitle>
        {info ? (
          <>
            <Note>
              {t(
                "Self-maintained: when Slack contradicts this page, the Maintenance Agent drafts a change request for the owner to review."
              )}
            </Note>
            {canEdit ? (
              <Select
                aria-label={t("Maintenance mode")}
                value={info.mode ?? ""}
                disabled={maintenance.saving}
                onChange={(event) =>
                  maintenance.setMode(
                    (event.target.value || null) as MaintenanceMode | null
                  )
                }
              >
                {documentId ? (
                  <option value="">
                    {t("Follow collection ({{ mode }})", {
                      mode: modeLabel(info.collectionMode),
                    })}
                  </option>
                ) : null}
                <option value={MaintenanceMode.Manual}>{t("Manual")}</option>
                <option value={MaintenanceMode.SelfMaintained}>
                  {t("Self-maintained")}
                </option>
              </Select>
            ) : (
              <Note>{modeLabel(info.effective)}</Note>
            )}
          </>
        ) : null}
        {maintenance.error ? (
          <ErrorText role="alert">{maintenance.error}</ErrorText>
        ) : null}
      </Section>
    ) : null;

  if (!channels) {
    return maintenanceSection || error ? (
      <Panel>
        {maintenanceSection}
        {error ? <ErrorText role="alert">{error}</ErrorText> : null}
      </Panel>
    ) : null;
  }

  const linked = new Set(channels.map((channel) => channel.channelId));
  const results = lookup.items.filter(
    (channel) => !linked.has(channel.channelId)
  );
  const lookupFailed = canEdit && lookup.failed;
  const notConnected =
    canEdit &&
    isEmpty &&
    !query &&
    lookup.loaded &&
    !lookup.failed &&
    lookup.items.length === 0;

  return (
    <Panel>
      {maintenanceSection}
      {notConnected ? (
        <Note>
          {t("Slack isn't connected yet. Ask an admin to set it up.")}
        </Note>
      ) : isEmpty ? (
        canEdit && !lookup.loaded ? null : (
          <Note>{t("No linked sources yet")}</Note>
        )
      ) : (
        <Chips>
          {channels.map((channel) => {
            const inherited = !!documentId && channel.source === "collection";
            return (
              <Chip key={channel.channelId}>
                <span>#{channel.name}</span>
                {documentId ? (
                  <Origin>
                    {inherited ? t("from collection") : t("on this page")}
                  </Origin>
                ) : null}
                {canEdit ? (
                  <RemoveButton
                    type="button"
                    disabled={saving}
                    aria-label={
                      inherited
                        ? t("Don't check this page against #{{ name }}", {
                            name: channel.name,
                          })
                        : t("Remove #{{ name }}", { name: channel.name })
                    }
                    onClick={() => remove(channel.channelId)}
                  >
                    <CloseIcon size={16} />
                  </RemoveButton>
                ) : null}
              </Chip>
            );
          })}
        </Chips>
      )}

      {canEdit && !notConnected ? (
        <>
          <Search
            type="search"
            value={query}
            placeholder={t("Search Slack channels…")}
            aria-label={t("Search Slack channels")}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Results>
            {results.map((channel) => (
              <li key={channel.channelId}>
                <ResultButton
                  type="button"
                  disabled={saving}
                  onClick={() => add(channel.channelId)}
                >
                  #{channel.name}
                </ResultButton>
              </li>
            ))}
          </Results>
        </>
      ) : null}
      {lookupFailed ? (
        <ErrorText role="alert">{t("Couldn't load Slack channels.")}</ErrorText>
      ) : null}
      {error ? <ErrorText role="alert">{error}</ErrorText> : null}
    </Panel>
  );
}

const Panel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 280px;
`;

const Section = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
`;

const SectionTitle = styled.div`
  font-size: 14px;
  font-weight: 500;
`;

const Select = styled.select`
  width: 100%;
  padding: 6px 10px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 6px;
  background: ${s("background")};
  color: ${s("text")};
  font: inherit;
  font-size: 14px;
`;

const Note = styled.div`
  font-size: 14px;
  color: ${s("textSecondary")};
`;

const Chips = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`;

const Chip = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 2px 10px;
  border-radius: 14px;
  background: ${s("backgroundSecondary")};
  font-size: 14px;
`;

const Origin = styled.span`
  font-size: 12px;
  color: ${s("textTertiary")};
`;

const RemoveButton = styled.button`
  display: inline-flex;
  align-items: center;
  border: 0;
  padding: 2px;
  border-radius: 50%;
  background: none;
  color: ${s("textSecondary")};
  cursor: var(--pointer);

  &:hover {
    background: ${s("divider")};
  }
`;

const Search = styled.input`
  width: 100%;
  padding: 6px 10px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 6px;
  background: ${s("background")};
  color: ${s("text")};
  font: inherit;
  font-size: 14px;
`;

const Results = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 200px;
  overflow-y: auto;
`;

const ResultButton = styled.button`
  display: block;
  width: 100%;
  padding: 4px 8px;
  border: 0;
  border-radius: 4px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: var(--pointer);

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;

const ErrorText = styled.div`
  font-size: 13px;
  color: ${s("danger")};
`;
