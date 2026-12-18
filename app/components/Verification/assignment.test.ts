import {
  NONE,
  backupAssignBody,
  buildBackupOptions,
  ownerAssignBody,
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
});
