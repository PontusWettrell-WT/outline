import { Op } from "sequelize";
import type { IncludeOptions, WhereOptions } from "sequelize";
import { Collection, Document } from "@server/models";

/**
 * The filters a document must pass to take part in verification: published,
 * not a template, not archived and in a collection.
 */
export const eligibleDocumentWhere: WhereOptions<Document> = {
  publishedAt: { [Op.ne]: null },
  template: false,
  archivedAt: null,
  collectionId: { [Op.ne]: null },
};

/**
 * The document columns needed to list a document: enough for its title, link
 * and collection, and none of the large content columns.
 */
export const listedDocumentAttributes = [
  "id",
  "title",
  "urlId",
  "collectionId",
  "teamId",
];

/** The collection columns needed to list a document. */
export const listedCollectionAttributes = ["id", "name"];

/**
 * Builds the include for the collection of an eligible document: a shared
 * collection that is not archived.
 *
 * @param collectionIds when given, only collections with these ids match, so
 * only documents the user can read are returned.
 * @param attributes when given, the collection columns to load.
 * @returns the collection include, which is required.
 */
export function eligibleCollectionInclude(
  collectionIds?: string[],
  attributes?: string[]
): IncludeOptions {
  return {
    ...(attributes ? { attributes } : {}),
    model: Collection.unscoped(),
    as: "collection",
    required: true,
    where: {
      ownerId: null,
      archivedAt: null,
      ...(collectionIds ? { id: collectionIds } : {}),
    },
  };
}

/**
 * Builds the include of the eligible document for a verification, with its
 * collection.
 *
 * @param collectionIds when given, restricts the collection (and so the
 * document) to these ids.
 * @param listed when true, loads only the columns needed to list the document
 * and its collection, leaving out the content.
 * @returns the document include, which is required.
 */
export function eligibleDocumentInclude(
  collectionIds?: string[],
  listed = false
): IncludeOptions {
  return {
    ...(listed ? { attributes: listedDocumentAttributes } : {}),
    model: Document.unscoped(),
    as: "document",
    required: true,
    where: eligibleDocumentWhere,
    include: [
      eligibleCollectionInclude(
        collectionIds,
        listed ? listedCollectionAttributes : undefined
      ),
    ],
  };
}
