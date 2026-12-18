import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { PeriodSelect } from "./PeriodSelect";
import { usePeriodSetting } from "./usePeriodSetting";

interface Props {
  /** The collection to set the Verification Period of. */
  collectionId: string;
}

/**
 * A field to set the Verification Period of a collection. It saves on its own
 * and is shown only to people who can update the collection.
 *
 * @param props the component props.
 * @returns the field, or null when the user cannot update the collection.
 */
export const CollectionPeriodField = observer(function CollectionPeriodField({
  collectionId,
}: Props) {
  const { collections } = useStores();
  const collection = collections.get(collectionId);
  const can = usePolicy(collection);
  const { t } = useTranslation();
  const { setting, inheritedMonths, save, saving } =
    usePeriodSetting(collectionId);

  if (!collection || collection.isPersonal || !can.update || !setting) {
    return null;
  }

  return (
    <PeriodSelect
      label={t("Verification period")}
      value={setting.months}
      inheritedMonths={inheritedMonths ?? setting.effective}
      onChange={save}
      disabled={saving}
    />
  );
});
