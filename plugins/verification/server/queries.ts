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
 * Builds the include for the collection of an eligible document: a shared
 * collection that is not archived.
 *
 * @param collectionIds when given, only collections with these ids match, so
 * only documents the user can read are returned.
 * @returns the collection include, which is required.
 */
export function eligibleCollectionInclude(
  collectionIds?: string[]
): IncludeOptions {
  return {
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
 * @returns the document include, which is required.
 */
export function eligibleDocumentInclude(
  collectionIds?: string[]
): IncludeOptions {
  return {
    model: Document.unscoped(),
    as: "document",
    required: true,
    where: eligibleDocumentWhere,
    include: [eligibleCollectionInclude(collectionIds)],
  };
}
