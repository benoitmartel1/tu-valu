import { belongsTo } from "./domain.js";
import { reportPercentage, isBonusStarEvent } from "./reportGrades.js";

function localeCmp(a, b) {
  return String(a || "").localeCompare(String(b || ""), "fr-FR", {
    sensitivity: "base",
    numeric: true,
  });
}

function parseStudentClassNum(student, classId) {
  const raw =
    (classId && student?.class_numbers?.[classId]) ?? student?.student_number;
  if (raw == null || String(raw).trim() === "") return NaN;
  const n = parseInt(String(raw).trim(), 10);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Compare two students within a single class to establish their #classe (1..N).
 * Priority:
 * 1. Explicit per-class / imported student_number (preserves Mozaïk #classe even
 *    when public lastname was truncated to 1 initial for Loi 25, and honors
 *    manual edits in the Identifiants tab).
 * 2. Server-computed surname_order from the student-surnames Edge Function.
 * 3. Full lastname (when > 1 char), then firstname.
 */
export function compareForClassNumber(a, b, classId = null) {
  const numA = parseStudentClassNum(a, classId);
  const numB = parseStudentClassNum(b, classId);
  const hasNumA = Number.isFinite(numA);
  const hasNumB = Number.isFinite(numB);

  if (hasNumA && hasNumB && numA !== numB) {
    return numA - numB;
  }

  const hasOrderA = Number.isInteger(a?.surname_order);
  const hasOrderB = Number.isInteger(b?.surname_order);
  if (hasOrderA && hasOrderB && a.surname_order !== b.surname_order) {
    return a.surname_order - b.surname_order;
  }

  if (hasNumA !== hasNumB) {
    // If only one has a number and surnames weren't comparable via surname_order,
    // compare full lastnames if available before putting unnumbered last.
    const lastA = (a?.lastname || "").trim();
    const lastB = (b?.lastname || "").trim();
    if (lastA.length > 1 && lastB.length > 1) {
      const lCmp = localeCmp(lastA, lastB);
      if (lCmp !== 0) return lCmp;
    }
    return hasNumA ? -1 : 1;
  }

  const lastA = (a?.lastname || "").trim();
  const lastB = (b?.lastname || "").trim();
  const lCmp = localeCmp(lastA, lastB);
  if (lCmp !== 0) return lCmp;

  return localeCmp(a?.firstname, b?.firstname);
}

/**
 * Dynamically recalculate #classe (1..N) for every class based on ALL students
 * belonging to that class (independent of absences/exclusions/filters).
 * Returns { [classId]: { [studentId]: number } }
 */
export function computeClassNumbersByClass(allStudents = [], classes = []) {
  const result = {};
  const classIds = new Set(classes.map((c) => c.id));
  for (const s of allStudents) {
    if (s?.class_id) classIds.add(s.class_id);
    for (const cid of s?.class_ids || []) {
      if (cid) classIds.add(cid);
    }
  }

  for (const classId of classIds) {
    const members = allStudents.filter((s) => belongsTo(s, classId));
    const sorted = [...members].sort((a, b) =>
      compareForClassNumber(a, b, classId),
    );
    const map = {};
    sorted.forEach((student, idx) => {
      map[student.id] = idx + 1;
    });
    result[classId] = map;
  }

  return result;
}

/**
 * Resolve a student's recalculated #classe in the active class context.
 */
export function getStudentClassNumber(
  classNumbersByClass,
  student,
  contextClassId = null,
  checkedClassIds = null,
) {
  if (!classNumbersByClass || !student) return null;
  if (
    contextClassId &&
    classNumbersByClass[contextClassId]?.[student.id] != null
  ) {
    return classNumbersByClass[contextClassId][student.id];
  }
  if (checkedClassIds && checkedClassIds.size > 0) {
    for (const cid of checkedClassIds) {
      if (classNumbersByClass[cid]?.[student.id] != null) {
        return classNumbersByClass[cid][student.id];
      }
    }
  }
  const fallbackCid = student.class_id || student.class_ids?.[0];
  return fallbackCid
    ? (classNumbersByClass[fallbackCid]?.[student.id] ?? null)
    : null;
}

export function formatClassNumber(num) {
  if (num == null || !Number.isFinite(Number(num))) return "";
  return String(num).padStart(2, "0");
}

/**
 * Compute the maximum pixel height allowed for the student pills area so
 * skill drop zones always retain at least 40% of the usable viewport height
 * (40/60 split between skill drop zones and student pills).
 */
export function computeStudentAreaBudget(availableHeight, skillCount) {
  if (
    !availableHeight ||
    availableHeight <= 0 ||
    !skillCount ||
    skillCount <= 0
  ) {
    return null;
  }
  return Math.max(96, Math.floor(availableHeight * 0.6 + 1e-6));
}

/**
 * Normalize an observation event onto [0, 1] using reportPercentage (handles
 * numeric, letter, and signed rubric scales uniformly).
 */
export function normalizeEventScore(event, skill) {
  if (isBonusStarEvent(event)) return 1.15;
  const pct = reportPercentage(event, skill);
  if (pct == null || !Number.isFinite(pct)) return null;
  return Math.max(0, Math.min(1, pct / 100));
}

/**
 * Unified student comparator shared across Evaluation, Classes, Stats, and Teams.
 *
 * sortBy: 'classNumber' | 'firstname' | 'lastname' | 'ability' | 'genderMF' | 'genderFM' | 'team'
 */
export function compareStudents(a, b, options = {}) {
  const {
    sortBy = "classNumber",
    classNumbersByClass = {},
    contextClassId = null,
    checkedClassIds = null,
    evalScoreMap = {},
    teamsActive = false,
    studentTeamMap = {},
    teams = [],
    classNameMap = {},
  } = options;

  const resolvePrimaryClass = (s) => {
    if (contextClassId && belongsTo(s, contextClassId)) return contextClassId;
    if (checkedClassIds && checkedClassIds.size > 0) {
      const found = (s.class_ids || [s.class_id]).find((id) =>
        checkedClassIds.has(id),
      );
      if (found) return found;
    }
    return s.class_id || s.class_ids?.[0] || null;
  };

  const compareByClassNum = () => {
    const cidA = resolvePrimaryClass(a);
    const cidB = resolvePrimaryClass(b);
    if (cidA !== cidB && classNameMap[cidA] && classNameMap[cidB]) {
      const cCmp = localeCmp(classNameMap[cidA], classNameMap[cidB]);
      if (cCmp !== 0) return cCmp;
    }
    const numA =
      getStudentClassNumber(classNumbersByClass, a, cidA, checkedClassIds) ??
      9999;
    const numB =
      getStudentClassNumber(classNumbersByClass, b, cidB, checkedClassIds) ??
      9999;
    if (numA !== numB) return numA - numB;
    return compareForClassNumber(a, b, cidA);
  };

  if (sortBy === "team" && teamsActive) {
    const teamIdA = studentTeamMap[a.id];
    const teamIdB = studentTeamMap[b.id];
    if (!teamIdA && !teamIdB) return compareByClassNum();
    if (!teamIdA) return 1;
    if (!teamIdB) return -1;
    if (teamIdA !== teamIdB) {
      const teamNameA = teams.find((t) => t.id === teamIdA)?.name || "";
      const teamNameB = teams.find((t) => t.id === teamIdB)?.name || "";
      const tCmp = localeCmp(teamNameA, teamNameB);
      if (tCmp !== 0) return tCmp;
    }
    return compareByClassNum();
  }

  if (sortBy === "firstname") {
    const fCmp = localeCmp(a.firstname, b.firstname);
    if (fCmp !== 0) return fCmp;
    return compareByClassNum();
  }

  if (sortBy === "lastname") {
    // When surnames are truncated to 1 letter, surname_order & #classe preserve true surname order
    if (
      Number.isInteger(a.surname_order) &&
      Number.isInteger(b.surname_order) &&
      a.surname_order !== b.surname_order
    ) {
      return a.surname_order - b.surname_order;
    }
    const lastA = (a.lastname || "").trim();
    const lastB = (b.lastname || "").trim();
    if (lastA.length > 1 && lastB.length > 1) {
      const lCmp = localeCmp(lastA, lastB);
      if (lCmp !== 0) return lCmp;
      return localeCmp(a.firstname, b.firstname);
    }
    const lCmp = localeCmp(lastA, lastB);
    if (lCmp !== 0 && lastA && lastB) return lCmp;
    return compareByClassNum();
  }

  if (sortBy === "genderMF" || sortBy === "genderFM") {
    const rank = (s) => {
      const g = String(s?.gender || "").trim().toUpperCase();
      if (sortBy === "genderMF") return g === "M" ? 0 : g === "F" ? 1 : 2;
      return g === "F" ? 0 : g === "M" ? 1 : 2;
    };
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    return compareByClassNum();
  }

  if (sortBy === "ability") {
    // Combine manual ability_level (1..5) and/or evaluation score [0..1]
    const manualA =
      a.ability_level != null ? (Number(a.ability_level) - 1) / 4 : null;
    const manualB =
      b.ability_level != null ? (Number(b.ability_level) - 1) / 4 : null;
    const evalA = evalScoreMap[a.id] ?? null;
    const evalB = evalScoreMap[b.id] ?? null;

    const scoreA =
      manualA != null && evalA != null
        ? 0.6 * manualA + 0.4 * evalA
        : (manualA ?? evalA);
    const scoreB =
      manualB != null && evalB != null
        ? 0.6 * manualB + 0.4 * evalB
        : (manualB ?? evalB);

    if (scoreA != null && scoreB != null && Math.abs(scoreB - scoreA) > 1e-6) {
      return scoreB - scoreA;
    }
    if (scoreA != null && scoreB == null) return -1;
    if (scoreA == null && scoreB != null) return 1;
    return compareByClassNum();
  }

  return compareByClassNum();
}
