import { Op, Sequelize } from "sequelize";
import type { IncludeOptions, WhereOptions } from "sequelize";
import { ChangeRequest, Collection, Document } from "@server/models";
import { ChangeRequestStatus } from "../shared/changeRequests";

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

/**
 * Counts the Open change requests of documents, in one grouped query. The
 * caller decides which documents are eligible and readable.
 *
 * @param documentIds the documents to count for.
 * @param options `includeService: false` leaves out service-authored requests,
 * for guests. Defaults to true.
 * @returns the count by document id. Documents with none are absent.
 */
export async function countOpenChangeRequests(
  documentIds: string[],
  options: { includeService?: boolean } = {}
): Promise<Map<string, number>> {
  if (!documentIds.length) {
    return new Map();
  }
  const rows = (await ChangeRequest.findAll({
    attributes: [
      "documentId",
      [Sequelize.fn("COUNT", Sequelize.col("id")), "count"],
    ],
    where: {
      documentId: documentIds,
      status: ChangeRequestStatus.Open,
      ...(options.includeService === false
        ? { authorUserId: { [Op.ne]: null } }
        : {}),
    },
    group: ["documentId"],
    raw: true,
  })) as unknown as { documentId: string; count: string }[];
  return new Map(rows.map((row) => [row.documentId, Number(row.count)]));
}
