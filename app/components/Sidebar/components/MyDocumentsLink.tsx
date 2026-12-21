import { DoneIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { ChangeRequestAttentionKind } from "../../../../plugins/verification/shared/types";
import { useMyDocuments } from "~/components/Verification/useMyDocuments";
import Flex from "~/components/Flex";
import Text from "~/components/Text";
import * as Scenes from "~/routes/scenes";
import { popIn } from "~/styles/animations";
import { myDocumentsPath } from "~/utils/routeHelpers";
import SidebarLink from "./SidebarLink";

/**
 * A sidebar link to the My documents page, with a badge showing how many of
 * the documents need attention.
 */
export function MyDocumentsLink() {
  const { t } = useTranslation();
  const { data } = useMyDocuments();
  const count =
    (data?.attention.length ?? 0) +
    (data?.changeRequests.filter(
      (r) => r.kind === ChangeRequestAttentionKind.Review,
    ).length ?? 0);
  const badge = count > 25 ? "25+" : String(count);

  return (
    <SidebarLink
      to={myDocumentsPath()}
      onClickIntent={Scenes.MyDocuments.preload}
      icon={<DoneIcon />}
      label={
        <Flex align="center" justify="space-between">
          {t("My documents")}
          {count > 0 ? (
            <Badge key={badge} size="xsmall" type="tertiary">
              {badge}
            </Badge>
          ) : null}
        </Flex>
      }
    />
  );
}

const Badge = styled(Text)`
  display: inline-block;
  margin: 0 4px;
  animation: ${popIn} 250ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
`;
