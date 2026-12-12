CREATE TABLE "TutorPreference" (
  "student_id" TEXT PRIMARY KEY REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "language" TEXT NOT NULL
);

CREATE TABLE "LevelTutorLesson" (
  "mastery_id" TEXT PRIMARY KEY REFERENCES "TopicMastery"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "test_id" TEXT NOT NULL REFERENCES "Test"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "turns" JSONB NOT NULL DEFAULT '[]',
  "memory" TEXT NOT NULL DEFAULT '',
  "strategy" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "language" TEXT,
  "first_taught_at" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "LevelTutorLesson_test_id_idx" ON "LevelTutorLesson"("test_id");
