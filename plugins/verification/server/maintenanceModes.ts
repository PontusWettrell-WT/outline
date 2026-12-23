import { Op } from "sequelize";
import type { Transaction } from "sequelize";
import type { Document } from "@server/models";
import { MaintenanceSetting } from "@server/models";
import { MaintenanceMode } from "../shared/types";
import type { MaintenanceModeInfo } from "../shared/types";

/**
 * Computes the Maintenance mode that applies to each of the given documents:
 * the document's own setting, else its collection's, else manual.
 *
 * @param documents the documents to resolve modes for.
 * @param transaction an optional transaction to read within.
 * @returns the effective mode, keyed by document id.
 */
export async function effectiveModesFor(
  documents: Document[],
  transaction?: Transaction
): Promise<Map<string, MaintenanceMode>> {
  const result = new Map<string, MaintenanceMode>();
  if (!documents.length) {
    return result;
  }

  const collectionIds = [
    ...new Set(documents.map((d) => d.collectionId).filter(Boolean)),
  ] as string[];

  const rows = await MaintenanceSetting.findAll({
    where: {
      [Op.or]: [
        { documentId: { [Op.in]: documents.map((d) => d.id) } },
        ...(collectionIds.length
          ? [{ collectionId: { [Op.in]: collectionIds } }]
          : []),
      ],
    },
    transaction,
  });

  const byDocument = new Map<string, MaintenanceMode>();
  const byCollection = new Map<string, MaintenanceMode>();
  for (const row of rows) {
    if (row.documentId) {
      byDocument.set(row.documentId, row.mode);
    } else if (row.collectionId) {
      byCollection.set(row.collectionId, row.mode);
    }
  }

  for (const document of documents) {
    result.set(
      document.id,
      byDocument.get(document.id) ??
        (document.collectionId
          ? byCollection.get(document.collectionId)
          : undefined) ??
        MaintenanceMode.Manual
    );
  }
  return result;
}

/**
 * Reads the Maintenance mode of a document or a collection.
 *
 * @param target the document, or the id of the collection.
 * @param transaction an optional transaction to read within.
 * @returns the own, collection and effective modes.
 */
export async function maintenanceModeInfo(
  target: { document?: Document; collectionId?: string },
  transaction?: Transaction
): Promise<MaintenanceModeInfo> {
  const { document } = target;
  const collectionId = document?.collectionId ?? target.collectionId;

  const [own, inherited] = await Promise.all([
    document
      ? MaintenanceSetting.findOne({
          where: { documentId: document.id },
          transaction,
        })
      : null,
    collectionId
      ? MaintenanceSetting.findOne({ where: { collectionId }, transaction })
      : null,
  ]);

  const collectionMode = inherited?.mode ?? null;
  const mode = document ? (own?.mode ?? null) : collectionMode;
  return {
    mode,
    collectionMode,
    effective: mode ?? collectionMode ?? MaintenanceMode.Manual,
  };
}
