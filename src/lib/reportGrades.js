import { gradeSnapshot, numericGrade, displayGrade, LETTERS } from "./domain.js";
export const REPORT_LETTERS = ["E", ...LETTERS];
export const BONUS_STAR_MARKER = "★";
export const CATEGORY_MODE_COMBINED = "__combined__";
export const CATEGORY_MODE_SEPARATE = "__separate__";

export function isCategoryCombined(skill) {
  return (
    Array.isArray(skill?.criteria) &&
    skill.criteria.includes(CATEGORY_MODE_COMBINED)
  );
}

export function categoryEventSign(event) {
  if (event?.criterion === "+1" || event?.level === "+1") return 1;
  if (event?.criterion === "-1" || event?.level === "-1") return -1;
  return null;
}

export function categoryEventName(event) {
  if (
    (event?.level === "+1" || event?.level === "-1") &&
    event?.criterion
  ) {
    return String(event.criterion);
  }
  return String(event?.level || "");
}

export function categorySummary(events, mode = "original") {
  let positives = 0;
  let negatives = 0;
  for (const event of events || []) {
    if (!event || event.level === "abs") continue;
    const sign = categoryEventSign(event);
    if (sign === 1) positives += 1;
    else if (sign === -1) negatives += 1;
  }
  const total = positives + negatives;
  const net = positives - negatives;
  const percent = total > 0 ? (positives / total) * 100 : null;
  let label = "—";
  if (total > 0) {
    if (mode === "percent") label = reportGradeLabel(percent, "percent");
    else if (mode === "letter") label = reportGradeLabel(percent, "letter");
    else label = net > 0 ? `+${net}` : net < 0 ? `−${Math.abs(net)}` : "0";
  }
  return { positives, negatives, total, net, percent, label };
}

export function categoryBreakdown(events) {
  const map = new Map();
  for (const event of events || []) {
    if (!event || event.level === "abs") continue;
    const name = categoryEventName(event);
    if (!name) continue;
    if (!map.has(name)) {
      map.set(name, { name, positives: 0, negatives: 0, total: 0, net: 0 });
    }
    const entry = map.get(name);
    const sign = categoryEventSign(event);
    if (sign === 1) {
      entry.positives += 1;
      entry.total += 1;
      entry.net += 1;
    } else if (sign === -1) {
      entry.negatives += 1;
      entry.total += 1;
      entry.net -= 1;
    }
  }
  return [...map.values()];
}

export function isBonusStarEvent(event) {
  return String(event?.comment || "").trim() === BONUS_STAR_MARKER;
}

export function formatEventComment(event) {
  if (!event?.comment) return "";
  return isBonusStarEvent(event) ? "" : event.comment;
}

function formatCategoryEventLabel(event) {
  if (event.criterion === "+1" || event.criterion === "-1") {
    return `${event.level} ${event.criterion === "+1" ? "+" : "−"}`;
  }
  if ((event.level === "+1" || event.level === "-1") && event.criterion) {
    return `${event.criterion} ${event.level === "+1" ? "+" : "−"}`;
  }
  return event.level;
}

export function reportPercentage(event, skill) {
  const value = numericGrade(event, skill);
  if (value == null) return null;
  if (isBonusStarEvent(event)) return 110;
  const snapshot = event.grading_snapshot || gradeSnapshot(skill || {});
  if (snapshot.mode === "letter") {
    const index = REPORT_LETTERS.indexOf(String(event.level));
    return index >= 0 ? (index + 1) * 10 : value * 10;
  }
  const labels = (snapshot.labels || []).filter(v => v !== "" && v != null).map(Number).filter(Number.isFinite);
  if (!labels.length) return null;
  const min = Math.min(0, ...labels), max = Math.max(...labels);
  // The 0–9 scale represents 1/10 through 10/10; 10 is the bonus star.
  if (min === 0 && labels.includes(0) && labels.includes(9) && max <= 10)
    return (Math.max(0, Math.min(10, value)) + 1) * 10;
  if (max <= min) return null;
  return Math.max(0, Math.min(100, (value - min) / (max - min) * 100));
}
export function gradeTone(percent) {
  if (percent == null || !Number.isFinite(percent)) return "";
  if (percent >= 80) return "pos";
  if (percent >= 60) return "mid";
  return "neg";
}

export function reportGradeLabel(value, mode, skill) {
  if (value == null) return "—";
  if (mode === "percent") return String(Math.ceil(value - 1e-9));
  if (mode === "letter") return REPORT_LETTERS[Math.max(0, Math.min(10, Math.floor(value / 10 + 1e-9) - 1))];
  return displayGrade(value, skill);
}
export function reportEventLabel(event, skill, mode) {
  if (event.level === "abs") return "ABS";
  const eventMode = event.grading_snapshot?.mode || skill?.grading_mode;
  if (eventMode === "category") return formatCategoryEventLabel(event);
  if (mode === "original" || !mode) return event.level;
  const percent = reportPercentage(event, skill);
  return percent == null ? event.level : reportGradeLabel(percent, mode);
}
