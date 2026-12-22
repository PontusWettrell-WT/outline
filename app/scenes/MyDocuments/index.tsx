import { DoneIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import Button from "~/components/Button";
import Heading from "~/components/Heading";
import PlaceholderText from "~/components/PlaceholderText";
import Scene from "~/components/Scene";
import Subheading from "~/components/Subheading";
import { Tab, Tabs } from "~/components/Tabs";
import Text from "~/components/Text";
import { useMyDocuments } from "~/components/Verification/useMyDocuments";
import useCurrentUser from "~/hooks/useCurrentUser";
import { client } from "~/utils/ApiClient";
import { AttentionList, YourChangeRequests } from "./components/AttentionList";
import { MyDocumentsTable } from "./components/MyDocumentsTable";
import { UnownedDocuments } from "./components/UnownedDocuments";

/**
 * The "My documents" page: the documents the current user owns, their
 * verification status and what needs doing. Admins also get a tab with
 * unowned documents.
 *
 * @returns the scene.
 */
function MyDocuments() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const { data, error, refresh } = useMyDocuments();
  const [tab, setTab] = React.useState<"mine" | "unowned">("mine");
  const [verifyingId, setVerifyingId] = React.useState<string>();

  React.useEffect(() => {
    // Refresh once when the page opens.
    void refresh();
  }, [refresh]);

  const handleVerify = React.useCallback(
    async (documentId: string) => {
      setVerifyingId(documentId);
      try {
        await client.post("/verifications.verify", { documentId });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("Request failed"));
      }

      try {
        await refresh();
      } finally {
        setVerifyingId(undefined);
      }
    },
    [refresh, t]
  );

  const handleShowMine = React.useCallback(() => setTab("mine"), []);
  const handleShowUnowned = React.useCallback(() => setTab("unowned"), []);
  const handleAssigned = React.useCallback(() => void refresh(), [refresh]);
  const handleRetry = React.useCallback(() => void refresh(), [refresh]);

  return (
    <Scene icon={<DoneIcon />} title={t("My documents")}>
      <Heading>{t("My documents")}</Heading>
      <Tabs>
        <Tab active={tab === "mine"} onClick={handleShowMine}>
          {t("My documents")}
        </Tab>
        {user.isAdmin ? (
          <Tab active={tab === "unowned"} onClick={handleShowUnowned}>
            {t("Unowned documents")}
          </Tab>
        ) : null}
      </Tabs>
      {tab === "unowned" && user.isAdmin ? (
        <>
          <Subheading>{t("Unowned documents")}</Subheading>
          <UnownedDocuments onAssigned={handleAssigned} />
        </>
      ) : data ? (
        <>
          <Subheading>{t("Needs your attention")}</Subheading>
          <AttentionList
            items={data.attention}
            changeRequests={data.changeRequests}
            verifyingId={verifyingId}
            onVerify={handleVerify}
          />
          {data.myChangeRequests.length ? (
            <>
              <Subheading>{t("Your change requests")}</Subheading>
              <YourChangeRequests changeRequests={data.myChangeRequests} />
            </>
          ) : null}
          <Subheading>{t("All my documents")}</Subheading>
          <MyDocumentsTable items={data.documents} />
        </>
      ) : error ? (
        <>
          <Text as="p" type="secondary">
            {t("Could not load your documents.")}
          </Text>
          <Button onClick={handleRetry} neutral>
            {t("Try again")}
          </Button>
        </>
      ) : (
        <PlaceholderText />
      )}
    </Scene>
  );
}

export default MyDocuments;
