import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { ChangeRequestStatus } from "../../../plugins/verification/shared/changeRequests";
import { useChangeRequest } from "~/components/ChangeRequests/useChangeRequest";
import LoadingIndicator from "~/components/LoadingIndicator";
import Scene from "~/components/Scene";
import Text from "~/components/Text";
import DraftEditor from "./components/DraftEditor";
import Review from "./components/Review";

/**
 * A change request: its author edits a Draft here, everyone else reviews it.
 *
 * @returns the scene.
 */
function ChangeRequestScene() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { request, error, conflict, conflictMessage, perform, reload } =
    useChangeRequest(id);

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

  return (
    <Scene title={t("Review change request")}>
      <Review
        request={request}
        perform={perform}
        reload={reload}
        conflictMessage={conflictMessage}
      />
    </Scene>
  );
}

export default observer(ChangeRequestScene);
