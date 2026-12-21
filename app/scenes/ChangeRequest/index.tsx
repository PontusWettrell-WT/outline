import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { ChangeRequestStatus } from "../../../plugins/verification/shared/changeRequests";
import ProposalDiff from "~/components/ChangeRequests/ProposalDiff";
import { useChangeRequest } from "~/components/ChangeRequests/useChangeRequest";
import Heading from "~/components/Heading";
import LoadingIndicator from "~/components/LoadingIndicator";
import Scene from "~/components/Scene";
import Text from "~/components/Text";
import DraftEditor from "./components/DraftEditor";

/**
 * A change request: its author edits a Draft here, everyone else reviews it.
 *
 * @returns the scene.
 */
function ChangeRequestScene() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { request, error, conflict, perform } = useChangeRequest(id);

  if (error) {
    return (
      <Scene title={t("Change request")}>
        <Text type="danger">{error.message}</Text>
      </Scene>
    );
  }

  if (!request) {
    return (
      <Scene title={t("Change request")}>
        <LoadingIndicator />
      </Scene>
    );
  }

  if (request.status === ChangeRequestStatus.Draft && request.abilities.edit) {
    return (
      <Scene title={t("Propose a change")}>
        <DraftEditor request={request} perform={perform} conflict={conflict} />
      </Scene>
    );
  }

  // Placeholder review view, replaced by the review screen.
  return (
    <Scene title={t("Review change request")}>
      <Heading>{t("Review change request")}</Heading>
      {request.summary && <Text as="p">{request.summary}</Text>}
      <ProposalDiff
        before={{ title: request.baseTitle, content: request.baseContent }}
        after={{ title: request.title, content: request.content }}
      />
    </Scene>
  );
}

export default observer(ChangeRequestScene);
