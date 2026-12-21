import { DoneIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import Scene from "~/components/Scene";

function MyDocuments() {
  const { t } = useTranslation();

  return <Scene icon={<DoneIcon />} title={t("My documents")} />;
}

export default MyDocuments;
