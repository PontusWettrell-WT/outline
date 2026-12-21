import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { useHistory } from "react-router-dom";
import { toast } from "sonner";
import { s } from "@shared/styles";
import {
  OutdatedReasonKind,
  VerificationStatus,
} from "../../../plugins/verification/shared/types";
import type { VerificationInfo } from "../../../plugins/verification/shared/types";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import type { Option } from "~/components/InputSelect";
import { InputSelect } from "~/components/InputSelect";
import Text from "~/components/Text";
import Time from "~/components/Time";
import useCurrentUser from "~/hooks/useCurrentUser";
import useStores from "~/hooks/useStores";
import { client } from "~/utils/ApiClient";
import { changeRequestPath } from "~/utils/routeHelpers";
import type { Named } from "./assignment";
import {
  SELF,
  backupAssignBody,
  buildBackupOptions,
  buildClaimOptions,
  buildOwnerOptions,
  claimBody,
  NONE,
  ownerAssignBody,
  showsValidUntil,
} from "./assignment";
import { PeriodSelect } from "./PeriodSelect";
import { inheritedPeriod } from "./period";
import type { VerificationRoute } from "./useVerification";

interface Props {
  /** The verification info to display. */
  info: VerificationInfo;
  /** Performs an action and replaces the info with the response. */
  perform: (
    route: VerificationRoute,
    body: Record<string, unknown>
  ) => Promise<void>;
  /** Called after an action that should close the popover. */
  onDone: () => void;
}

/**
 * The contents of the verification popover: details of the current state and
 * the actions the viewer is allowed to take.
 *
 * @param props the component props.
 * @returns the popover body.
 */
export const VerificationPopover = observer(function VerificationPopover({
  info,
  perform,
  onDone,
}: Props) {
  const { t } = useTranslation();
  const { abilities } = info;
  const history = useHistory();
  const [flagging, setFlagging] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [claimFor, setClaimFor] = React.useState(SELF);

  const run = React.useCallback(
    async (
      route: VerificationRoute,
      body: Record<string, unknown>,
      close = true
    ) => {
      setBusy(true);
      try {
        await perform(route, body);
        if (close) {
          onDone();
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("Request failed"));
      } finally {
        setBusy(false);
      }
    },
    [perform, onDone, t]
  );

  const handleVerify = React.useCallback(() => run("verify", {}), [run]);
  const handleClaim = React.useCallback(
    () => run("claim", claimBody(claimFor)),
    [run, claimFor]
  );
  const handlePropose = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await client.post<{ data: { id: string } }>(
        "/changeRequests.create",
        { documentId: info.documentId }
      );
      onDone();
      history.push(changeRequestPath(res.data.id));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Request failed"));
    } finally {
      setBusy(false);
    }
  }, [info.documentId, onDone, history, t]);
  const handleStartFlag = React.useCallback(() => setFlagging(true), []);
  const handleCancelFlag = React.useCallback(() => {
    setFlagging(false);
    setReason("");
  }, []);
  const handleReasonChange = React.useCallback(
    (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setReason(ev.target.value),
    []
  );
  const handleSubmitFlag = React.useCallback(
    (ev: React.FormEvent) => {
      ev.preventDefault();
      if (!reason.trim()) {
        return;
      }
      void run("flag", { reason: reason.trim() });
    },
    [reason, run]
  );

  return (
    <Flex column gap={12} role="group" aria-label={t("Verification details")}>
      <Details>
        <StatusText info={info} />
        {info.validUntil && showsValidUntil(info) ? (
          <Text as="p" type="secondary" size="small">
            {t("Valid until")} <Time dateTime={info.validUntil} />
          </Text>
        ) : null}
        <Text as="p" type="secondary" size="small">
          {info.owner
            ? t("Owner: {{ name }}", { name: info.owner.name })
            : t("No owner")}
        </Text>
        {info.backupOwner ? (
          <Text as="p" type="secondary" size="small">
            {t("Backup Owner: {{ name }}", { name: info.backupOwner.name })}
          </Text>
        ) : null}
      </Details>

      {abilities.claim && !flagging ? (
        <ClaimFor value={claimFor} onChange={setClaimFor} busy={busy} />
      ) : null}

      {flagging ? (
        <form onSubmit={handleSubmitFlag} aria-label={t("Flag as outdated")}>
          <Input
            type="textarea"
            label={t("Reason")}
            value={reason}
            onChange={handleReasonChange}
            rows={3}
            autoFocus
            required
          />
          <Flex gap={8} justify="flex-end">
            <Button type="button" neutral onClick={handleCancelFlag}>
              {t("Cancel")}
            </Button>
            <Button type="submit" danger disabled={busy || !reason.trim()}>
              {t("Flag as outdated")}
            </Button>
          </Flex>
        </form>
      ) : (
        <Flex gap={8} wrap>
          {abilities.verify ? (
            <Button onClick={handleVerify} disabled={busy}>
              {t("Verify")}
            </Button>
          ) : null}
          {abilities.claim ? (
            <Button neutral onClick={handleClaim} disabled={busy}>
              {t("Claim")}
            </Button>
          ) : null}
          {abilities.flag ? (
            <Button neutral onClick={handleStartFlag} disabled={busy}>
              {t("Flag as outdated")}
            </Button>
          ) : null}
          {abilities.proposeChange ? (
            <Button neutral onClick={handlePropose} disabled={busy}>
              {t("Propose a change")}
            </Button>
          ) : null}
        </Flex>
      )}

      {abilities.assign && !flagging ? (
        <AssignSection info={info} run={run} busy={busy} />
      ) : null}
      {abilities.setPeriod && !flagging ? (
        <PeriodSection info={info} run={run} busy={busy} />
      ) : null}
    </Flex>
  );
});

const StatusText = ({ info }: { info: VerificationInfo }) => {
  const { t } = useTranslation();

  if (info.status === VerificationStatus.Verified) {
    return (
      <Text as="p" size="small">
        {info.verifiedBy
          ? t("Verified by {{ name }}", { name: info.verifiedBy.name })
          : t("Verified")}
        {info.verifiedAt ? (
          <>
            {" "}
            <Time dateTime={info.verifiedAt} addSuffix />
          </>
        ) : null}
      </Text>
    );
  }

  if (info.status === VerificationStatus.Outdated) {
    const reason = info.outdatedReason;
    if (reason?.kind === OutdatedReasonKind.Flag) {
      return (
        <Text as="p" size="small">
          {reason.by
            ? t("Flagged as outdated by {{ name }}", { name: reason.by.name })
            : t("Flagged as outdated")}
          {reason.text ? `: ${reason.text}` : ""}
        </Text>
      );
    }
    if (reason?.kind === OutdatedReasonKind.Expired) {
      return (
        <Text as="p" size="small">
          {t("Its verification period ran out.")}
        </Text>
      );
    }
    return (
      <Text as="p" size="small">
        {t("This document is outdated.")}
      </Text>
    );
  }

  return (
    <Text as="p" size="small">
      {t("This document has not been verified.")}
    </Text>
  );
};

interface ClaimForProps {
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
}

/** Lets the viewer claim for a group they belong to instead of themselves. */
const ClaimFor = observer(function ClaimFor({
  value,
  onChange,
  busy,
}: ClaimForProps) {
  const { t } = useTranslation();
  const { groups } = useStores();
  const user = useCurrentUser({ rejectOnEmpty: false });
  const userId = user?.id;
  const [memberOf, setMemberOf] = React.useState<Named[]>([]);

  React.useEffect(() => {
    if (!userId) {
      return;
    }

    let cancelled = false;
    groups
      .fetchAll({ userId })
      .then((results) => {
        if (!cancelled) {
          setMemberOf(results.map(({ id, name }) => ({ id, name })));
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [groups, userId]);

  const options = React.useMemo(
    () => buildClaimOptions(memberOf, t("Myself")),
    [memberOf, t]
  );

  if (!memberOf.length) {
    return null;
  }

  return (
    <InputSelect
      label={t("Claim for")}
      options={options}
      value={value}
      onChange={onChange}
      disabled={busy}
    />
  );
});

/** The props of the owner and backup owner pickers. */
export interface AssignProps {
  info: VerificationInfo;
  run: (
    route: VerificationRoute,
    body: Record<string, unknown>,
    close?: boolean
  ) => Promise<void>;
  busy: boolean;
}

/**
 * The owner and backup owner pickers.
 *
 * @param props the component props.
 * @returns the pickers.
 */
export const AssignSection = observer(function AssignSection({
  info,
  run,
  busy,
}: AssignProps) {
  const { t } = useTranslation();
  const { users, groups } = useStores();

  // Load every user and group so that any of them can be picked.
  React.useEffect(() => {
    void users.fetchAll.ifNeeded().catch(() => undefined);
    void groups.fetchAll.ifNeeded().catch(() => undefined);
  }, [users, groups]);

  const ownerOptions = React.useMemo<Option[]>(
    () =>
      buildOwnerOptions(users.activeOrInvited, groups.orderedData, info.owner, {
        none: t("No owner"),
        people: t("People"),
        groups: t("Groups"),
      }),
    [t, users.activeOrInvited, groups.orderedData, info.owner]
  );

  const backupOptions = React.useMemo<Option[]>(
    () =>
      buildBackupOptions(
        groups.orderedData,
        t("No Backup Owner"),
        info.backupOwner
      ),
    [t, groups.orderedData, info.backupOwner]
  );

  const handleOwnerChange = React.useCallback(
    (value: string) => {
      void run("assign", ownerAssignBody(value), false);
    },
    [run]
  );

  const handleBackupChange = React.useCallback(
    (value: string) => {
      void run("assign", backupAssignBody(value), false);
    },
    [run]
  );

  const ownerValue = info.owner ? `${info.owner.type}:${info.owner.id}` : NONE;

  return (
    <Assign>
      <InputSelect
        label={t("Owner")}
        options={ownerOptions}
        value={ownerValue}
        onChange={handleOwnerChange}
        disabled={busy}
      />
      <InputSelect
        label={t("Backup Owner")}
        options={backupOptions}
        value={info.backupOwner?.id ?? NONE}
        onChange={handleBackupChange}
        disabled={busy}
      />
    </Assign>
  );
});

const PeriodSection = ({ info, run, busy }: AssignProps) => {
  const { documents } = useStores();
  const collectionId = documents.get(info.documentId)?.collectionId;
  const overridden = info.periodOverrideMonths !== null;
  const [fetched, setFetched] = React.useState<number>();

  React.useEffect(() => {
    if (!overridden) {
      return;
    }

    let cancelled = false;
    client
      .post<{ data: { effective: number } }>("/verifications.periods", {
        collectionId,
      })
      .then((res) => {
        if (!cancelled) {
          setFetched(res.data.effective);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [overridden, collectionId]);

  const inherited = inheritedPeriod(
    info.periodMonths,
    info.periodOverrideMonths,
    fetched
  );
  const handleChange = React.useCallback(
    (months: number | null) => {
      void run("setPeriod", { months }, false);
    },
    [run]
  );

  return (
    <Assign>
      <PeriodSelect
        value={info.periodOverrideMonths}
        inheritedMonths={inherited ?? info.periodMonths}
        onChange={handleChange}
        disabled={busy}
      />
    </Assign>
  );
};

const Details = styled.div`
  & > p {
    margin: 0 0 4px;
  }
`;

const Assign = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid ${s("divider")};
`;
