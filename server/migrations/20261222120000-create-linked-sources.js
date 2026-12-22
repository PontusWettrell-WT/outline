"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "linked_sources",
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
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
          documentId: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "documents", key: "id" },
            onDelete: "CASCADE",
          },
          kind: { type: Sequelize.STRING, allowNull: false },
          externalId: { type: Sequelize.STRING, allowNull: false },
          name: { type: Sequelize.STRING, allowNull: false },
          excluded: {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: false,
          },
          // Users are soft-deleted, so this intentionally does not cascade.
          createdById: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "users" },
          },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE linked_sources ADD CONSTRAINT linked_sources_one_target CHECK (("collectionId" IS NULL) <> ("documentId" IS NULL))`,
        { transaction }
      );
      await queryInterface.addIndex(
        "linked_sources",
        ["collectionId", "kind", "externalId"],
        { unique: true, transaction }
      );
      await queryInterface.addIndex(
        "linked_sources",
        ["documentId", "kind", "externalId"],
        { unique: true, transaction }
      );
      await queryInterface.addIndex("linked_sources", ["teamId"], {
        transaction,
      });

      await queryInterface.createTable(
        "slack_channels",
        {
          id: { type: Sequelize.UUID, allowNull: false, primaryKey: true },
          teamId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "teams" },
            onDelete: "CASCADE",
          },
          channelId: { type: Sequelize.STRING, allowNull: false },
          name: { type: Sequelize.STRING, allowNull: false },
          syncedAt: { type: Sequelize.DATE, allowNull: false },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );
      await queryInterface.addIndex("slack_channels", ["teamId", "channelId"], {
        unique: true,
        transaction,
      });

      await queryInterface.createTable(
        "drift_checks",
        {
          documentId: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
            references: { model: "documents", key: "id" },
            onDelete: "CASCADE",
          },
          teamId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "teams" },
            onDelete: "CASCADE",
          },
          lastCheckedAt: { type: Sequelize.DATE, allowNull: false },
          channelCursors: {
            type: Sequelize.JSONB,
            allowNull: false,
            defaultValue: {},
          },
          lastResult: { type: Sequelize.STRING, allowNull: false },
          lastConflict: { type: Sequelize.JSONB, allowNull: true },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );
      await queryInterface.addIndex(
        "drift_checks",
        ["teamId", "lastCheckedAt"],
        {
          transaction,
        }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("drift_checks", { transaction });
      await queryInterface.dropTable("slack_channels", { transaction });
      await queryInterface.dropTable("linked_sources", { transaction });
    });
  },
};
