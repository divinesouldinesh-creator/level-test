import assert from "node:assert/strict";
import { it } from "node:test";
import { TopicMasteryStatus, type PrismaClient } from "@prisma/client";
import { listMasteryQueue } from "./topicMastery.js";

it("counts a borrowed topic bank across branches at its source order", async () => {
  const level = { id: "current", name: "Level 2", order: 2, subjectId: "subject" };
  const bankLevels = [{ id: "branch-a", order: 1 }, { id: "branch-b", order: 1 }];
  const db = {
    classSubject: { findMany: () => [{ subjectId: "subject", subject: { name: "Math" } }] },
    level: {
      findMany({ where }: { where: { order?: { in: number[] } } }) {
        if (!where.order) return [level];
        assert.deepEqual(where.order.in, [1]);
        return bankLevels;
      },
    },
    studentProgress: { findMany: () => [] },
    levelTopicParticipation: {
      findMany: () => [{
        levelId: level.id,
        topicId: "topic",
        questionLevelOrder: 1,
        topic: { name: "Fractions", lesson: null },
      }],
    },
    topicPerformance: { findMany: () => [{ topicId: "topic", attemptedTotal: 2, correctTotal: 0 }] },
    question: {
      groupBy({ where }: { where: { levelId: { in: string[] } } }) {
        assert.deepEqual(where.levelId.in, ["branch-a", "branch-b"]);
        return bankLevels.map(({ id }) => ({ levelId: id, topicId: "topic", _count: { _all: 2 } }));
      },
    },
    topicMastery: {
      findMany: () => [{ id: "mastery", levelId: level.id, topicId: "topic", status: TopicMasteryStatus.NEEDS_WORK }],
    },
  } as unknown as PrismaClient;
  const queue = await listMasteryQueue(db, "student", "class");
  assert.equal(queue.length, 1);
  assert.equal(queue[0]?.levelId, level.id);
  assert.equal(queue[0]?.questionCount, 4);
});
