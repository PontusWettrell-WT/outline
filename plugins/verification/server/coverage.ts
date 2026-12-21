import { Op } from "sequelize";
import type { NavigationNode } from "@shared/types";
import { sortNavigationNodes } from "@shared/utils/collections";
import type { Collection, User } from "@server/models";
import { Document, DocumentVerification } from "@server/models";
import { VerificationStatus } from "../shared/types";
import type {
  VerificationCoverage,
  VerificationCoverageItem,
} from "../shared/types";

/** The most not-verified pages listed in a coverage result. */
export const MaxNotVerifiedListed = 20;

/**
 * The ids of every non-draft page below a root, depth-first in tree order.
 *
 * @param structure the document structure of a collection.
 * @param rootDocumentId the page to look below, or null for the whole collection.
 * @returns the ids, excluding the root itself; empty if the root is not in the tree.
 */
export function subtreeDocumentIds(
  structure: NavigationNode[],
  rootDocumentId: string | null
): string[] {
  const ids: string[] = [];

  const collect = (nodes: NavigationNode[]) => {
    for (const node of nodes) {
      if (node.isDraft) {
        continue;
      }
      ids.push(node.id);
      collect(node.children ?? []);
    }
  };

  if (rootDocumentId === null) {
    collect(structure);
    return ids;
  }

  const find = (nodes: NavigationNode[]): NavigationNode | undefined => {
    for (const node of nodes) {
      if (node.id === rootDocumentId) {
        return node;
      }
      const found = find(node.children ?? []);
      if (found) {
        return found;
      }
    }
    return undefined;
  };

  const root = find(structure);
  if (root) {
    collect(root.children ?? []);
  }
  return ids;
}

/**
 * Counts how many eligible pages below a target are verified.
 *
 * @param collection the collection containing the target.
 * @param rootDocumentId the page to count below, or null for the collection.
 * @param viewer the user the counts are for, already authorized to read the collection.
 * @returns the coverage counts and the first not-verified pages.
 */
export async function computeCoverage(
  collection: Collection,
  rootDocumentId: string | null,
  viewer: User
): Promise<VerificationCoverage> {
  const empty: VerificationCoverage = {
    verified: 0,
    total: 0,
    notVerified: [],
    notVerifiedCount: 0,
  };

  if (collection.isPersonal || collection.archivedAt || collection.deletedAt) {
    return empty;
  }

  const ids = subtreeDocumentIds(
    // Sorted as the sidebar sorts the tree, so the list reads in the same order.
    sortNavigationNodes(await collection.structureFor(viewer), collection.sort),
    rootDocumentId
  );
  if (ids.length === 0) {
    return empty;
  }

  const [documents, verifications] = await Promise.all([
    // oxlint-disable-next-line access/no-unsafe-find -- ids come from the tree of a collection the viewer is authorized to read
    Document.unsafeFindAll({
      where: {
        id: ids,
        collectionId: collection.id,
        publishedAt: { [Op.ne]: null },
        template: false,
        archivedAt: null,
      },
      attributes: ["id", "urlId", "title", "collectionId"],
    }),
    DocumentVerification.findAll({
      where: { documentId: ids },
      attributes: ["documentId", "status"],
    }),
  ]);

  const documentsById = new Map(documents.map((doc) => [doc.id, doc]));
  const statusById = new Map(
    verifications.map((row) => [row.documentId, row.status])
  );

  let verified = 0;
  let total = 0;
  const notVerified: VerificationCoverageItem[] = [];
  for (const id of ids) {
    const document = documentsById.get(id);
    if (!document) {
      continue;
    }
    total += 1;
    const status = statusById.get(id) ?? VerificationStatus.Unverified;
    if (status === VerificationStatus.Verified) {
      verified += 1;
    } else if (notVerified.length < MaxNotVerifiedListed) {
      notVerified.push({
        id: document.id,
        title: document.title,
        url: document.url,
        status,
      });
    }
  }

  return { verified, total, notVerified, notVerifiedCount: total - verified };
}
