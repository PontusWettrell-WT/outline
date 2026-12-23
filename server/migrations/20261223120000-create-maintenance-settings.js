"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "maintenance_settings",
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
          mode: { type: Sequelize.STRING, allowNull: false },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );

      await queryInterface.sequelize.query(
        `ALTER TABLE maintenance_settings ADD CONSTRAINT maintenance_settings_one_target CHECK (("collectionId" IS NULL) <> ("documentId" IS NULL))`,
        { transaction }
      );
      await queryInterface.addIndex("maintenance_settings", ["collectionId"], {
        unique: true,
        transaction,
      });
      await queryInterface.addIndex("maintenance_settings", ["documentId"], {
        unique: true,
        transaction,
      });
      await queryInterface.addIndex("maintenance_settings", ["teamId"], {
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("maintenance_settings");
  },
};
