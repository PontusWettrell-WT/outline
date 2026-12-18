import { VerificationStatus } from "../../../plugins/verification/shared/types";
import {
  NONE,
  SELF,
  backupAssignBody,
  buildBackupOptions,
  buildClaimOptions,
  buildOwnerOptions,
  claimBody,
  ownerAssignBody,
  showsValidUntil,
} from "./assignment";

describe("assignment", () => {
  it("clears the owner with nulls", () => {
    expect(ownerAssignBody(NONE)).toEqual({
      ownerUserId: null,
      ownerGroupId: null,
    });
  });

  it("assigns a user or group owner and clears the other", () => {
    expect(ownerAssignBody("user:u1")).toEqual({
      ownerUserId: "u1",
      ownerGroupId: null,
    });
    expect(ownerAssignBody("group:g1")).toEqual({
      ownerGroupId: "g1",
      ownerUserId: null,
    });
  });

  it("clears the Backup Owner with null", () => {
    expect(backupAssignBody(NONE)).toEqual({ backupGroupId: null });
    expect(backupAssignBody("g1")).toEqual({ backupGroupId: "g1" });
  });

  it("offers a No Backup Owner option that carries the clear value", () => {
    const options = buildBackupOptions(
      [{ id: "g1", name: "Team" }],
      "No Backup Owner"
    );

    expect(options[0]).toEqual({
      type: "item",
      label: "No Backup Owner",
      value: NONE,
    });
    expect(options).toContainEqual({
      type: "item",
      label: "Team",
      value: "g1",
    });
  });

  it("keeps the current Backup Owner selectable when it is not loaded", () => {
    const options = buildBackupOptions(
      [{ id: "g1", name: "Team" }],
      "No Backup Owner",
      { id: "g9", name: "Far away" }
    );

    expect(options).toContainEqual({
      type: "item",
      label: "Far away",
      value: "g9",
    });
    expect(
      buildBackupOptions([{ id: "g1", name: "Team" }], "None", {
        id: "g1",
        name: "Team",
      }).filter((option) => option.type === "item")
    ).toHaveLength(2);
  });

  it("lists people and groups and keeps the current owner selectable", () => {
    const labels = { none: "No owner", people: "People", groups: "Groups" };
    const options = buildOwnerOptions(
      [{ id: "u1", name: "Ada" }],
      [{ id: "g1", name: "Team" }],
      { type: "user", id: "u9", name: "Grace" },
      labels
    );

    expect(options[0]).toEqual({
      type: "item",
      label: "No owner",
      value: NONE,
    });
    expect(options).toContainEqual({
      type: "item",
      label: "Ada",
      value: "user:u1",
    });
    expect(options).toContainEqual({
      type: "item",
      label: "Team",
      value: "group:g1",
    });
    expect(options).toContainEqual({
      type: "item",
      label: "Grace",
      value: "user:u9",
    });

    const groupOwned = buildOwnerOptions(
      [],
      [{ id: "g1", name: "Team" }],
      { type: "group", id: "g1", name: "Team" },
      labels
    );
    expect(
      groupOwned.filter(
        (option) => option.type === "item" && option.value === "group:g1"
      )
    ).toHaveLength(1);
  });

  it("claims for yourself or for one of your groups", () => {
    const options = buildClaimOptions([{ id: "g1", name: "Team" }], "Myself");

    expect(options[0]).toEqual({ type: "item", label: "Myself", value: SELF });
    expect(options).toContainEqual({
      type: "item",
      label: "Team",
      value: "g1",
    });
    expect(claimBody(SELF)).toEqual({});
    expect(claimBody("g1")).toEqual({ groupId: "g1" });
  });

  it("shows Valid until for verified and previously verified documents", () => {
    expect(
      showsValidUntil({
        status: VerificationStatus.Verified,
        validUntil: "2027-01-01",
      })
    ).toBe(true);
    expect(
      showsValidUntil({
        status: VerificationStatus.Unverified,
        validUntil: "2027-01-01",
      })
    ).toBe(true);
    expect(
      showsValidUntil({
        status: VerificationStatus.Unverified,
        validUntil: null,
      })
    ).toBe(false);
    expect(
      showsValidUntil({
        status: VerificationStatus.Outdated,
        validUntil: "2027-01-01",
      })
    ).toBe(false);
  });
});
