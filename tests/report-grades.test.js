import test from "node:test";
import assert from "node:assert/strict";
import {
  reportPercentage,
  reportGradeLabel,
  reportEventLabel,
  BONUS_STAR_MARKER,
  CATEGORY_MODE_COMBINED,
  CATEGORY_MODE_SEPARATE,
  isBonusStarEvent,
  isCategoryCombined,
  categoryEventSign,
  categoryEventName,
  categorySummary,
  categoryBreakdown,
  gradeTone,
  formatEventComment,
} from "../src/lib/reportGrades.js";
const skill = { grading_mode: "numeric", scale: ["1", "2", "3", "4", "5"] };
test("report conversion uses each observation's recorded scale", () => {
  assert.equal(reportPercentage({ level: "4" }, skill), 80);
  assert.equal(reportPercentage({ level: "4", grading_snapshot: { mode: "numeric", labels: ["0", "10"] } }, skill), 40);
  assert.equal(reportEventLabel({ level: "4" }, skill, "percent"), "80");
  assert.equal(reportEventLabel({ level: "4" }, skill, "original"), "4");
});
test("signed scales map their full range and conversion excludes missing and categorical marks", () => {
  const signed = { scale: ["-3", "0", "3"] };
  assert.equal(reportPercentage({ level: "-3" }, signed), 0);
  assert.equal(reportPercentage({ level: "0" }, signed), 50);
  assert.equal(reportPercentage({ level: "3" }, signed), 100);
  for (const level of ["abs", "", null]) assert.equal(reportPercentage({ level }, skill), null);
  assert.equal(reportEventLabel({ level: "abs" }, skill, "percent"), "ABS");
  assert.equal(reportEventLabel({ level: "Acquis" }, { grading_mode: "category" }, "letter"), "Acquis");
  assert.equal(reportPercentage({ level: "2" }, {}), null);
});
test("report letters follow the documented bands with stable boundaries", () => {
  assert.equal(reportGradeLabel(0, "letter"), "E");
  assert.equal(reportGradeLabel(10, "letter"), "E");
  assert.equal(reportGradeLabel(20, "letter"), "D");
  assert.equal(reportGradeLabel(80, "letter"), "B+");
  assert.equal(reportGradeLabel(90, "letter"), "A-");
  assert.equal(reportGradeLabel(90.01, "letter"), "A-");
  assert.equal(reportGradeLabel(100, "letter"), "A");
  assert.equal(reportGradeLabel(null, "percent"), "—");
  const letters = { grading_mode: "letter", scale: ["D", "C", "B", "A"] };
  assert.equal(reportPercentage({ level: "B" }, letters), 70);
});

test("0–9 marks match the requested E–A scale and reserve A+ for the bonus star", () => {
  const skill = { scale: Array.from({ length: 10 }, (_, i) => String(i)) };
  const letters = ["E", "D", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
  letters.forEach((letter, level) => {
    const event = { level: String(level) };
    assert.equal(reportEventLabel(event, skill, "letter"), letter);
    assert.equal(reportEventLabel(event, skill, "percent"), String((level + 1) * 10));
  });
  const snapshot = { mode: "numeric", labels: skill.scale };
  assert.equal(reportEventLabel({ level: "9", grading_snapshot: snapshot }, { scale: ["1", "5"] }, "letter"), "A");
  assert.equal(reportGradeLabel(105, "letter"), "A");
  assert.equal(reportEventLabel({ level: "A+" }, { grading_mode: "letter", scale: letters }, "percent"), "110");
});

test("fractional percentages stay in the reached grade band", () => {
  const six = { scale: ["1", "2", "3", "4", "5", "6"] };
  assert.equal(reportEventLabel({ level: "5" }, six, "letter"), "B+");
  assert.equal(reportGradeLabel(83.33, "letter"), "B+");
  assert.equal(reportGradeLabel(89.99, "letter"), "B+");
  assert.equal(reportGradeLabel(90, "letter"), "A-");
  assert.equal(reportGradeLabel(99.99, "letter"), "A-");
  assert.equal(reportGradeLabel(100, "letter"), "A");
  assert.equal(reportGradeLabel(109.99, "letter"), "A");
  assert.equal(reportGradeLabel(110, "letter"), "A+");
});

test("report percentages round up for display without changing letter thresholds", () => {
  assert.equal(reportGradeLabel(83.333333, "percent"), "84");
  assert.equal(reportGradeLabel(66.666667, "percent"), "67");
  assert.equal(reportGradeLabel(50, "percent"), "50");
  assert.equal(reportGradeLabel(110, "percent"), "110");
  assert.equal(reportGradeLabel(83.333333, "letter"), "B+");
});

test("category observations format +/- signs and preserve plain labels", () => {
  const catSkill = { grading_mode: "category", scale: ["Respect", "Effort"] };
  assert.equal(reportEventLabel({ level: "Respect", criterion: "+1" }, catSkill, "original"), "Respect +");
  assert.equal(reportEventLabel({ level: "Respect", criterion: "-1" }, catSkill, "percent"), "Respect −");
  assert.equal(reportEventLabel({ level: "Effort", criterion: "+1" }, catSkill, "letter"), "Effort +");
  assert.equal(reportEventLabel({ level: "Acquis" }, catSkill, "letter"), "Acquis");
  assert.equal(reportEventLabel({ level: "+1", criterion: "Respect" }, catSkill, "original"), "Respect +");
});

test("bonus star marker scores as 110% (A+) across numeric, letter, and rubric scales", () => {
  const starEvent = { level: "5", comment: BONUS_STAR_MARKER };
  assert.equal(isBonusStarEvent(starEvent), true);
  assert.equal(isBonusStarEvent({ level: "5", comment: "Bon travail" }), false);
  assert.equal(formatEventComment(starEvent), "");
  assert.equal(formatEventComment({ level: "5", comment: "Bon travail" }), "Bon travail");

  assert.equal(reportPercentage(starEvent, skill), 110);
  assert.equal(reportEventLabel(starEvent, skill, "letter"), "A+");
  assert.equal(reportEventLabel(starEvent, skill, "percent"), "110");

  const zeroNine = { grading_mode: "numeric", scale: Array.from({ length: 10 }, (_, i) => String(i)) };
  assert.equal(reportPercentage({ level: "9", comment: BONUS_STAR_MARKER }, zeroNine), 110);
  assert.equal(reportEventLabel({ level: "9", comment: BONUS_STAR_MARKER }, zeroNine, "letter"), "A+");

  const letters = { grading_mode: "letter", scale: ["D", "C", "B", "A"] };
  assert.equal(reportPercentage({ level: "A", comment: BONUS_STAR_MARKER }, letters), 110);
  assert.equal(reportEventLabel({ level: "A", comment: BONUS_STAR_MARKER }, letters, "letter"), "A+");

  const rubric = { grading_mode: "rubric", scale: ["-3", "0", "3"] };
  assert.equal(reportPercentage({ level: "3", comment: BONUS_STAR_MARKER }, rubric), 110);
  assert.equal(reportEventLabel({ level: "3", comment: BONUS_STAR_MARKER }, rubric, "percent"), "110");
});

test("category mode toggle, summary average (+/-, %, letter), and per-category breakdown", () => {
  assert.equal(isCategoryCombined({ grading_mode: "category" }), false);
  assert.equal(isCategoryCombined({ grading_mode: "category", criteria: [CATEGORY_MODE_SEPARATE] }), false);
  assert.equal(isCategoryCombined({ grading_mode: "category", criteria: [CATEGORY_MODE_COMBINED] }), true);

  const sample = [
    ...Array.from({ length: 5 }, () => ({ level: "Esprit sportif", criterion: "+1" })),
    ...Array.from({ length: 3 }, () => ({ level: "Esprit sportif", criterion: "-1" })),
    { level: "abs" },
  ];
  assert.deepEqual(categorySummary(sample, "original"), {
    positives: 5,
    negatives: 3,
    total: 8,
    net: 2,
    percent: 62.5,
    label: "+2",
  });
  assert.equal(categorySummary(sample, "percent").label, "63");
  assert.equal(categorySummary(sample, "letter").label, "B-");

  const tied = [
    { level: "Respect", criterion: "+1" },
    { level: "Respect", criterion: "-1" },
  ];
  assert.equal(categorySummary(tied, "original").label, "0");
  assert.equal(categorySummary(tied, "percent").label, "50");

  const negative = [
    { level: "Respect", criterion: "-1" },
    { level: "Respect", criterion: "-1" },
  ];
  assert.equal(categorySummary(negative, "original").label, "−2");
  assert.equal(categorySummary([{ level: "Acquis" }], "original").label, "—");

  assert.equal(categoryEventSign({ level: "Respect", criterion: "+1" }), 1);
  assert.equal(categoryEventSign({ level: "Respect", criterion: "-1" }), -1);
  assert.equal(categoryEventName({ level: "Respect", criterion: "+1" }), "Respect");
  assert.equal(categoryEventName({ level: "+1", criterion: "Respect" }), "Respect");

  const mixed = [
    { level: "Esprit sportif", criterion: "+1" },
    { level: "Respect", criterion: "+1" },
    { level: "Esprit sportif", criterion: "-1" },
    { level: "Esprit sportif", criterion: "+1" },
  ];
  assert.deepEqual(categoryBreakdown(mixed), [
    { name: "Esprit sportif", positives: 2, negatives: 1, total: 3, net: 1 },
    { name: "Respect", positives: 1, negatives: 0, total: 1, net: 1 },
  ]);
});

test("gradeTone maps percentages to pos / mid / neg color bands", () => {
  assert.equal(gradeTone(null), "");
  assert.equal(gradeTone(100), "pos");
  assert.equal(gradeTone(80), "pos");
  assert.equal(gradeTone(79.9), "mid");
  assert.equal(gradeTone(60), "mid");
  assert.equal(gradeTone(59.9), "neg");
  assert.equal(gradeTone(0), "neg");
});
