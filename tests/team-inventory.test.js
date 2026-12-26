import test from "node:test";
import assert from "node:assert/strict";
import {
  encodeTeamColor,
  decodeTeamColor,
  isBatchExpired,
  buildTeamInventory,
  EPHEMERAL_TTL_MS,
} from "../src/lib/teamInventory.js";
import {
  computeClassNumbersByClass,
  compareStudents,
  normalizeEventScore,
  computeStudentAreaBudget,
} from "../src/lib/studentOrder.js";
import { BONUS_STAR_MARKER } from "../src/lib/reportGrades.js";

test("team color encoding keeps pure CSS hex on decode and preserves metadata", () => {
  const encoded = encodeTeamColor("#FF0000", {
    pinned: true,
    label: "Tchoukball, examen 14 février",
    classIds: ["c-101"],
  });
  const decoded = decodeTeamColor(encoded);
  assert.equal(decoded.color, "#FF0000");
  assert.equal(decoded.meta.pinned, true);
  assert.equal(decoded.meta.ephemeral, false);
  assert.equal(decoded.meta.label, "Tchoukball, examen 14 février");
  assert.deepEqual(decoded.meta.classIds, ["c-101"]);

  // Legacy plain hex color decodes cleanly without metadata
  assert.deepEqual(decodeTeamColor("#0066CC"), { color: "#0066CC", meta: null });
});

test("ephemeral batches expire after 24h while pinned and legacy batches never auto-expire", () => {
  const now = Date.parse("2026-12-20T18:00:00Z");
  const oldIso = new Date(now - EPHEMERAL_TTL_MS - 60_000).toISOString();
  const recentIso = new Date(now - 3600_000).toISOString();

  assert.equal(
    isBatchExpired({ ephemeral: true, pinned: false, createdAt: oldIso }, now),
    true,
  );
  assert.equal(
    isBatchExpired({ ephemeral: true, pinned: false, createdAt: recentIso }, now),
    false,
  );
  assert.equal(
    isBatchExpired({ ephemeral: false, pinned: true, createdAt: oldIso }, now),
    false,
  );
  // Legacy batch (ephemeral: false, pinned: false)
  assert.equal(
    isBatchExpired({ ephemeral: false, pinned: false, createdAt: oldIso }, now),
    false,
  );
});

test("buildTeamInventory infers group membership and strips metadata from team colors", () => {
  const classes = [
    { id: "c101", name: "101" },
    { id: "c201", name: "201" },
  ];
  const students = [
    { id: "s1", firstname: "Leïla", class_id: "c101", class_ids: ["c101"] },
    { id: "s2", firstname: "Justine", class_id: "c101", class_ids: ["c101"] },
  ];
  const rawTeams = [
    {
      id: "t1",
      batch_id: "b1",
      name: "Loups agiles",
      color: encodeTeamColor("#FF0000", {
        pinned: true,
        label: "Volley 9 janvier",
      }),
      created_at: "2026-01-09T14:00:00Z",
    },
    {
      id: "t2",
      batch_id: "b1",
      name: "Tigres rusés",
      color: "#0066CC",
      created_at: "2026-01-09T14:00:01Z",
    },
  ];
  const rels = [
    { student_id: "s1", team_id: "t1" },
    { student_id: "s2", team_id: "t2" },
  ];

  const { normalizedTeams, batches } = buildTeamInventory(
    rawTeams,
    rels,
    students,
    classes,
  );

  assert.equal(normalizedTeams[0].color, "#FF0000");
  assert.equal(batches.length, 1);
  assert.equal(batches[0].label, "Volley 9 janvier");
  assert.equal(batches[0].pinned, true);
  assert.deepEqual(batches[0].classIds, ["c101"]);
  assert.deepEqual(batches[0].classNames, ["101"]);
  assert.equal(batches[0].studentCount, 2);

  // Calling buildTeamInventory a second time on already-normalized teams (e.g. LiveSession computed)
  // must preserve pinned state and custom label!
  const secondPass = buildTeamInventory(
    normalizedTeams,
    rels,
    students,
    classes,
  );
  assert.equal(secondPass.batches[0].pinned, true);
  assert.equal(secondPass.batches[0].label, "Volley 9 janvier");
});

test("computeClassNumbersByClass recalculates 1..N per class even with Loi 25 truncated surnames", () => {
  const classes = [{ id: "101", name: "101" }];
  const students = [
    { id: "eliana", class_id: "101", class_ids: ["101"], firstname: "Eliana", lastname: "B", class_numbers: { "101": "03" } },
    { id: "henri", class_id: "101", class_ids: ["101"], firstname: "Henri", lastname: "B", class_numbers: { "101": "04" } },
    { id: "justine", class_id: "101", class_ids: ["101"], firstname: "Justine", lastname: "B", class_numbers: { "101": "02" } },
    { id: "leila", class_id: "101", class_ids: ["101"], firstname: "Leïla Aïcha", lastname: "", class_numbers: { "101": "01" } },
  ];

  const byClass = computeClassNumbersByClass(students, classes);
  assert.deepEqual(byClass["101"], {
    leila: 1,
    justine: 2,
    eliana: 3,
    henri: 4,
  });

  const sorted = [...students].sort((a, b) =>
    compareStudents(a, b, {
      sortBy: "classNumber",
      classNumbersByClass: byClass,
      contextClassId: "101",
    }),
  );
  assert.deepEqual(
    sorted.map((s) => s.id),
    ["leila", "justine", "eliana", "henri"],
  );
});

test("bonus star outranks max regular score in normalizeEventScore and ability sort", () => {
  const skill = { grading_mode: "numeric", scale: ["1", "2", "3", "4", "5"] };
  const regularMax = normalizeEventScore({ level: "5" }, skill);
  const starredMax = normalizeEventScore({ level: "5", comment: BONUS_STAR_MARKER }, skill);
  assert.equal(regularMax, 1);
  assert.equal(starredMax, 1.15);

  const sReg = { id: "reg", firstname: "Alice", lastname: "A", class_id: "101" };
  const sStar = { id: "star", firstname: "Bob", lastname: "B", class_id: "101" };
  const sorted = [sReg, sStar].sort((a, b) =>
    compareStudents(a, b, {
      sortBy: "ability",
      evalScoreMap: { reg: regularMax, star: starredMax },
    }),
  );
  assert.deepEqual(
    sorted.map((s) => s.id),
    ["star", "reg"],
  );
});

test("compareStudents supports genderMF and genderFM sorting preserving #classe and placing unstated last", () => {
  const classes = [{ id: "101", name: "101" }];
  const students = [
    { id: "f1", firstname: "Chloé", lastname: "A", gender: "F", class_id: "101", class_ids: ["101"], class_numbers: { "101": "01" } },
    { id: "m1", firstname: "Bob", lastname: "B", gender: "M", class_id: "101", class_ids: ["101"], class_numbers: { "101": "02" } },
    { id: "o1", firstname: "Alex", lastname: "C", gender: null, class_id: "101", class_ids: ["101"], class_numbers: { "101": "03" } },
    { id: "f2", firstname: "Dana", lastname: "D", gender: "F", class_id: "101", class_ids: ["101"], class_numbers: { "101": "04" } },
    { id: "m2", firstname: "Éric", lastname: "E", gender: "M", class_id: "101", class_ids: ["101"], class_numbers: { "101": "05" } },
  ];
  const classNumbersByClass = computeClassNumbersByClass(students, classes);

  const mf = [...students].sort((a, b) =>
    compareStudents(a, b, { sortBy: "genderMF", classNumbersByClass, contextClassId: "101" }),
  );
  assert.deepEqual(mf.map((s) => s.id), ["m1", "m2", "f1", "f2", "o1"]);

  const fm = [...students].sort((a, b) =>
    compareStudents(a, b, { sortBy: "genderFM", classNumbersByClass, contextClassId: "101" }),
  );
  assert.deepEqual(fm.map((s) => s.id), ["f1", "f2", "m1", "m2", "o1"]);
});

test("computeStudentAreaBudget uses 40/60 split (40% skills, 60% student pills)", () => {
  assert.equal(computeStudentAreaBudget(800, 0), null);
  assert.equal(computeStudentAreaBudget(0, 3), null);
  assert.equal(computeStudentAreaBudget(800, 1), 480);
  assert.equal(computeStudentAreaBudget(800, 4), 480);
  assert.equal(computeStudentAreaBudget(800, 6), 480);
  assert.equal(computeStudentAreaBudget(150, 6), 96);
});
