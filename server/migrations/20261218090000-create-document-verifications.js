"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "document_verifications",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
          },
          teamId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "teams" },
            onDelete: "CASCADE",
          },
          documentId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "documents", key: "id" },
            onDelete: "CASCADE",
          },
          // Users and groups are soft-deleted, so these intentionally do not cascade.
          ownerUserId: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "users" },
          },
          ownerGroupId: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "groups" },
          },
          backupGroupId: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "groups" },
          },
          status: {
            type: Sequelize.STRING,
            allowNull: false,
            defaultValue: "unverified",
          },
          verifiedAt: { type: Sequelize.DATE, allowNull: true },
          verifiedById: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "users" },
          },
          verifiedHash: { type: Sequelize.STRING, allowNull: true },
          outdatedAt: { type: Sequelize.DATE, allowNull: true },
          outdatedReasonKind: { type: Sequelize.STRING, allowNull: true },
          outdatedReasonText: { type: Sequelize.TEXT, allowNull: true },
          outdatedById: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "users" },
          },
          unownedAt: { type: Sequelize.DATE, allowNull: true },
          periodMonths: { type: Sequelize.INTEGER, allowNull: true },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );

      await queryInterface.addIndex("document_verifications", ["documentId"], {
        unique: true,
        transaction,
      });
      await queryInterface.addIndex(
        "document_verifications",
        ["teamId", "status"],
        { transaction }
      );
      await queryInterface.addIndex("document_verifications", ["ownerUserId"], {
        transaction,
      });
      await queryInterface.addIndex(
        "document_verifications",
        ["ownerGroupId"],
        { transaction }
      );
      await queryInterface.addIndex(
        "document_verifications",
        ["backupGroupId"],
        { transaction }
      );

      await queryInterface.createTable(
        "verification_periods",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
          },
          teamId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "teams" },
            onDelete: "CASCADE",
          },
          collectionId: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "collections", key: "id" },
            onDelete: "CASCADE",
          },
          months: { type: Sequelize.INTEGER, allowNull: false },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );

      await queryInterface.sequelize.query(
        `CREATE UNIQUE INDEX "verification_periods_team_id_collection_id" ON "verification_periods" ("teamId", "collectionId") NULLS NOT DISTINCT`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("verification_periods", { transaction });
      await queryInterface.dropTable("document_verifications", {
        transaction,
      });
    });
  },
};
