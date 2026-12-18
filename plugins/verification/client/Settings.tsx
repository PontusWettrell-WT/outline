import { useTranslation } from "react-i18next";
import Heading from "~/components/Heading";
import Scene from "~/components/Scene";
import Text from "~/components/Text";
import { PeriodSelect } from "~/components/Verification/PeriodSelect";
import { usePeriodSetting } from "~/components/Verification/usePeriodSetting";
import { DefaultVerificationPeriodMonths } from "../shared/types";
import Icon from "./Icon";

/**
 * Workspace settings for the default Verification Period.
 *
 * @returns the settings scene.
 */
function Settings() {
  const { t } = useTranslation();
  const { setting, save, saving } = usePeriodSetting();

  return (
    <Scene title={t("Verification")} icon={<Icon />}>
      <Heading>{t("Verification")}</Heading>
      <Text as="p" type="secondary">
        {t(
          "A document becomes outdated when its verification is older than the verification period. Collections and documents can override the period set here."
        )}
      </Text>
      {setting ? (
        <PeriodSelect
          label={t("Default verification period")}
          value={setting.months}
          inheritedMonths={DefaultVerificationPeriodMonths}
          onChange={save}
          disabled={saving}
        />
      ) : null}
    </Scene>
  );
}

export default Settings;
