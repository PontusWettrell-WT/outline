"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "change_requests",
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
          // Users are soft-deleted, so these intentionally do not cascade.
          authorUserId: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "users" },
          },
          authorServiceName: { type: Sequelize.STRING, allowNull: true },
          createdById: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "users" },
          },
          status: {
            type: Sequelize.STRING,
            allowNull: false,
            defaultValue: "draft",
          },
          summary: { type: Sequelize.TEXT, allowNull: true },
          baseTitle: { type: Sequelize.STRING, allowNull: false },
          baseContent: { type: Sequelize.JSONB, allowNull: false },
          baseHash: { type: Sequelize.STRING, allowNull: false },
          title: { type: Sequelize.STRING, allowNull: false },
          content: { type: Sequelize.JSONB, allowNull: false },
          previousProposal: { type: Sequelize.JSONB, allowNull: true },
          submittedAt: { type: Sequelize.DATE, allowNull: true },
          statusChangedAt: { type: Sequelize.DATE, allowNull: true },
          acceptedById: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "users" },
          },
          rejectedById: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "users" },
          },
          rejectReason: { type: Sequelize.TEXT, allowNull: true },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );

      await queryInterface.addIndex(
        "change_requests",
        ["documentId", "status"],
        {
          transaction,
        }
      );
      await queryInterface.addIndex(
        "change_requests",
        ["authorUserId", "status"],
        { transaction }
      );
      await queryInterface.addIndex("change_requests", ["teamId", "status"], {
        transaction,
      });

      await queryInterface.createTable(
        "change_request_comments",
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
          changeRequestId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "change_requests", key: "id" },
            onDelete: "CASCADE",
          },
          userId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "users" },
          },
          text: { type: Sequelize.TEXT, allowNull: false },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );

      await queryInterface.addIndex(
        "change_request_comments",
        ["changeRequestId", "createdAt"],
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("change_request_comments", {
        transaction,
      });
      await queryInterface.dropTable("change_requests", { transaction });
    });
  },
};
