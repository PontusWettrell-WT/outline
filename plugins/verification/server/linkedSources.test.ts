import {
  buildCollection,
  buildDocument,
  buildLinkedSource,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { effectiveChannels, effectiveChannelsFor } from "./linkedSources";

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
  const base = { teamId: team.id, createdById: user.id };
  return { team, user, collection, document, base };
}

describe("effectiveChannels", () => {
  it("inherits the collection's channels", async () => {
    const { collection, document, base } = await setup();
    await buildLinkedSource({
      ...base,
      collectionId: collection.id,
      externalId: "C1",
      name: "general",
    });

    expect(await effectiveChannels(document)).toEqual([
      { channelId: "C1", name: "general", source: "collection" },
    ]);
  });

  it("adds the document's own channels with source document", async () => {
    const { collection, document, base } = await setup();
    await buildLinkedSource({
      ...base,
      collectionId: collection.id,
      externalId: "C2",
      name: "zeta",
    });
    await buildLinkedSource({
      ...base,
      documentId: document.id,
      externalId: "C1",
      name: "alpha",
    });

    expect(await effectiveChannels(document)).toEqual([
      { channelId: "C1", name: "alpha", source: "document" },
      { channelId: "C2", name: "zeta", source: "collection" },
    ]);
  });

  it("leaves out a channel the document excludes", async () => {
    const { collection, document, base } = await setup();
    await buildLinkedSource({
      ...base,
      collectionId: collection.id,
      externalId: "C1",
      name: "general",
    });
    await buildLinkedSource({
      ...base,
      documentId: document.id,
      externalId: "C1",
      name: "general",
      excluded: true,
    });

    expect(await effectiveChannels(document)).toEqual([]);
  });

  it("does not inherit from a parent document", async () => {
    const { team, user, collection, document, base } = await setup();
    const child = await buildDocument({
      teamId: team.id,
      userId: user.id,
      collectionId: collection.id,
      parentDocumentId: document.id,
    });
    await buildLinkedSource({
      ...base,
      documentId: document.id,
      externalId: "C1",
      name: "parent-only",
    });

    expect(await effectiveChannels(child)).toEqual([]);
  });

  it("batched form matches the single form for several documents", async () => {
    const { team, user, collection, document, base } = await setup();
    const otherCollection = await buildCollection({
      teamId: team.id,
      userId: user.id,
    });
    const second = await buildDocument({
      teamId: team.id,
      userId: user.id,
      collectionId: collection.id,
    });
    const third = await buildDocument({
      teamId: team.id,
      userId: user.id,
      collectionId: otherCollection.id,
    });
    await buildLinkedSource({
      ...base,
      collectionId: collection.id,
      externalId: "C1",
      name: "general",
    });
    await buildLinkedSource({
      ...base,
      collectionId: otherCollection.id,
      externalId: "C2",
      name: "other",
    });
    await buildLinkedSource({
      ...base,
      documentId: second.id,
      externalId: "C1",
      name: "general",
      excluded: true,
    });
    await buildLinkedSource({
      ...base,
      documentId: third.id,
      externalId: "C3",
      name: "extra",
    });

    const docs = [document, second, third];
    const batched = await effectiveChannelsFor(docs);
    for (const doc of docs) {
      expect(batched.get(doc.id)).toEqual(await effectiveChannels(doc));
    }
    expect(batched.get(second.id)).toEqual([]);
    expect(batched.get(third.id)).toHaveLength(2);
  });
});
