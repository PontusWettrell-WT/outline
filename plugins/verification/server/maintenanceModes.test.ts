import { MaintenanceSetting } from "@server/models";
import {
  buildCollection,
  buildDocument,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { MaintenanceMode } from "../shared/types";
import { effectiveModesFor, maintenanceModeInfo } from "./maintenanceModes";

async function setup() {
  const team = await buildTeam();
  const user = await buildUser({ teamId: team.id });
  const collection = await buildCollection({
    teamId: team.id,
    userId: user.id,
  });
  const document = await buildDocument({
    teamId: team.id,
    userId: user.id,
    collectionId: collection.id,
  });
  return { team, user, collection, document };
}

describe("effectiveModesFor", () => {
  it("defaults to manual", async () => {
    const { document } = await setup();
    const modes = await effectiveModesFor([document]);
    expect(modes.get(document.id)).toEqual(MaintenanceMode.Manual);
  });

  it("returns an empty map for no documents", async () => {
    expect((await effectiveModesFor([])).size).toEqual(0);
  });

  it("inherits the collection's mode", async () => {
    const { team, collection, document } = await setup();
    await MaintenanceSetting.create({
      teamId: team.id,
      collectionId: collection.id,
      mode: MaintenanceMode.SelfMaintained,
    });
    const modes = await effectiveModesFor([document]);
    expect(modes.get(document.id)).toEqual(MaintenanceMode.SelfMaintained);
  });

  it("lets the document's own mode override the collection's", async () => {
    const { team, collection, document } = await setup();
    await MaintenanceSetting.create({
      teamId: team.id,
      collectionId: collection.id,
      mode: MaintenanceMode.SelfMaintained,
    });
    await MaintenanceSetting.create({
      teamId: team.id,
      documentId: document.id,
      mode: MaintenanceMode.Manual,
    });
    const modes = await effectiveModesFor([document]);
    expect(modes.get(document.id)).toEqual(MaintenanceMode.Manual);
  });

  it("resolves documents across collections independently", async () => {
    const a = await setup();
    const b = await setup();
    await MaintenanceSetting.create({
      teamId: a.team.id,
      collectionId: a.collection.id,
      mode: MaintenanceMode.SelfMaintained,
    });
    const modes = await effectiveModesFor([a.document, b.document]);
    expect(modes.get(a.document.id)).toEqual(MaintenanceMode.SelfMaintained);
    expect(modes.get(b.document.id)).toEqual(MaintenanceMode.Manual);
  });
});

describe("maintenanceModeInfo", () => {
  it("reports a document's own and inherited mode", async () => {
    const { team, collection, document } = await setup();
    await MaintenanceSetting.create({
      teamId: team.id,
      collectionId: collection.id,
      mode: MaintenanceMode.SelfMaintained,
    });
    expect(await maintenanceModeInfo({ document })).toEqual({
      mode: null,
      collectionMode: MaintenanceMode.SelfMaintained,
      effective: MaintenanceMode.SelfMaintained,
    });
  });

  it("reports a collection's mode as its own and inherited mode", async () => {
    const { team, collection } = await setup();
    await MaintenanceSetting.create({
      teamId: team.id,
      collectionId: collection.id,
      mode: MaintenanceMode.SelfMaintained,
    });
    expect(await maintenanceModeInfo({ collectionId: collection.id })).toEqual({
      mode: MaintenanceMode.SelfMaintained,
      collectionMode: MaintenanceMode.SelfMaintained,
      effective: MaintenanceMode.SelfMaintained,
    });
  });
});
