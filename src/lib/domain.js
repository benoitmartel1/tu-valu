export const LETTERS = ["D", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
export const SIMPLE_LETTERS = ["D", "C", "B", "A"];

export function gradeScale(mode = "numeric", modifiers = true) {
  return mode === "letter" ? (modifiers ? LETTERS : SIMPLE_LETTERS) : [];
}
export function gradeSnapshot(skill) {
  return {
    mode: skill.grading_mode || "numeric",
    labels: [...(skill.scale || [])],
    criteria: [...(skill.criteria || [])],
  };
}
export function numericGrade(event, skill) {
  if (event.level === "abs") return null;
  const scale = event.grading_snapshot || gradeSnapshot(skill || {});
  if (scale.mode === "category") return null;
  if (scale.mode === "letter") {
    const index = scale.labels.indexOf(String(event.level));
    return index < 0 ? null : ((index + 1) / scale.labels.length) * 10;
  }
  if (event.level === "" || event.level == null) return null;
  const n = Number(event.level);
  return Number.isFinite(n) ? n : null;
}
export function displayGrade(value, skill) {
  if (value == null) return "—";
  if (skill?.grading_mode === "letter") {
    const labels = skill.scale || [];
    return (
      labels[
        Math.max(
          0,
          Math.min(
            labels.length - 1,
            Math.ceil((value / 10) * labels.length - 1e-9) - 1,
          ),
        )
      ] || "—"
    );
  }
  return typeof value === "number"
    ? String(Math.round(value * 10) / 10)
    : String(value);
}
export function studentName(student, override) {
  const prefs =
    override?.individual !== false ? student.name_display_prefs : override;
  const p = prefs || { showFirstname: true };
  const parts = [];
  if (p.showFirstname && student.firstname) parts.push(student.firstname);
  if (p.showInitial && student.lastname) parts.push(`${student.lastname[0]}.`);
  if (p.showLastname && student.lastname) parts.push(student.lastname);
  if (p.showCustomName && student.custom_name) parts.push(student.custom_name);
  return parts.join(" ");
}
export function fullName(student) {
  return [student.firstname, student.lastname].filter(Boolean).join(" ");
}
export function belongsTo(student, classId) {
  return student.class_ids
    ? student.class_ids.includes(classId)
    : student.class_id === classId;
}
export function observationClass(student, selectedClasses, focusedClass) {
  const ids = student.class_ids || [student.class_id];
  if (selectedClasses.has(focusedClass) && ids.includes(focusedClass))
    return focusedClass;
  return (
    ids.find((id) => selectedClasses.has(id)) ||
    ids.find((id) => id === focusedClass) ||
    ids[0]
  );
}
export function isSkillComplete(studentId, skill, counts) {
  return (
    skill.max_observations > 0 &&
    (counts[studentId]?.[skill.id] || 0) >= skill.max_observations
  );
}
export function isStudentComplete(studentId, skills, counts) {
  return (
    skills.length > 0 &&
    skills.every((skill) => isSkillComplete(studentId, skill, counts))
  );
}
export function roundBrightness(count, cohortCounts) {
  const baseline = cohortCounts.length ? Math.min(...cohortCounts) : 0;
  return count > baseline
    ? Math.max(0.36, 0.55 - (count - baseline - 1) * 0.08)
    : 1;
}
export function birthdayInDays(birthDate, today = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate || "");
  if (!match) return null;
  const month = Number(match[2]) - 1,
    day = Number(match[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  const start = Date.UTC(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  );
  let birthday = Date.UTC(today.getFullYear(), month, day);
  if (birthday < start)
    birthday = Date.UTC(today.getFullYear() + 1, month, day);
  return Math.round((birthday - start) / 86400000);
}
export function csvText(rows) {
  const escape = (value) => {
    let text = String(value ?? "");
    // Spreadsheet applications must not interpret student-controlled text as formulas.
    if (/^[=+@\t\r]/.test(text) || /^-(?!\d+(?:\.\d+)?$)/.test(text))
      text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return "\uFEFF" + rows.map((row) => row.map(escape).join(",")).join("\r\n");
}
export function parseDelimited(text) {
  const first = text.split(/\r?\n/)[0] || "";
  const delimiter = first.includes("\t")
    ? "\t"
    : first.includes(";")
      ? ";"
      : ",";
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === delimiter && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted)
    throw new Error("Guillemet non fermé dans les données importées.");
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
export function photoCandidates(filename, students, options = {}) {
  const { groupScoped = false } = options;
  const normalize = (v) =>
    String(v || "")
      .replace(/œ/gi, "oe")
      .replace(/æ/gi, "ae")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const name = normalize(filename.replace(/\.[^.]+$/, ""));
  const tokens = name.split(" ").filter(Boolean),
    compact = tokens.join("");
  return students
    .map((student) => {
      const first = normalize(student.firstname),
        last = normalize(student.lastname);
      const record = normalize(student.record_number);
      const firstTokens = first.split(" ").filter(Boolean),
        lastTokens = last.split(" ").filter(Boolean);
      const isSingleInitial =
        lastTokens.length === 1 && lastTokens[0].length === 1;
      const isCompoundInitials =
        lastTokens.length >= 2 && lastTokens.every((t) => t.length === 1);
      const isTruncatedInitial = isSingleInitial || isCompoundInitials;
      const hasFullLast =
        !isTruncatedInitial &&
        lastTokens.length > 0 &&
        lastTokens.every((t) => tokens.includes(t));
      const hasFirst =
        firstTokens.length > 0 && firstTokens.every((t) => tokens.includes(t));
      const hasPrimaryFirst =
        firstTokens.length > 0 && tokens.includes(firstTokens[0]);

      // Consume each firstname token once so surname=firstname (e.g. Martin_Martin) still keeps its surname token
      const remainingPool = [...tokens];
      for (const ft of firstTokens) {
        const idx = remainingPool.indexOf(ft);
        if (idx !== -1) remainingPool.splice(idx, 1);
      }
      const surnameTokens = remainingPool.filter((t) => !/^\d+$/.test(t));

      let hasExactCompoundInitials = false;
      let hasLeadingInitial = false;
      let hasAnyInitial = false;

      if (isSingleInitial) {
        const initial = lastTokens[0];
        hasLeadingInitial =
          surnameTokens.length > 0 && surnameTokens[0].startsWith(initial);
        hasAnyInitial = surnameTokens.some((t) => t.startsWith(initial));
      } else if (isCompoundInitials) {
        // e.g. DB lastname "C-T" against filename "Charron-Tremblay"
        hasExactCompoundInitials =
          surnameTokens.length >= lastTokens.length &&
          lastTokens.every((init, idx) =>
            surnameTokens[idx]?.startsWith(init),
          );
        const poolCopy = [...surnameTokens];
        const allPartsMatched = lastTokens.every((init) => {
          const idx = poolCopy.findIndex((t) => t.startsWith(init));
          if (idx === -1) return false;
          poolCopy.splice(idx, 1);
          return true;
        });
        hasLeadingInitial =
          allPartsMatched ||
          (surnameTokens.length > 0 &&
            surnameTokens[0].startsWith(lastTokens[0]));
        hasAnyInitial = surnameTokens.some((t) =>
          lastTokens.some((init) => t.startsWith(init)),
        );
      }

      const firstSpecBonus = Math.min(4, firstTokens.length);

      let score = record && tokens.includes(record) ? 120 : 0;
      if (
        first &&
        last &&
        !isTruncatedInitial &&
        (compact === (first + last).replaceAll(" ", "") ||
          compact === (last + first).replaceAll(" ", ""))
      )
        score = Math.max(score, 100);
      if (hasFirst && hasFullLast) score = Math.max(score, 100);
      else if (hasFirst && hasExactCompoundInitials)
        score = Math.max(score, 95 + firstSpecBonus);
      else if (hasFirst && hasLeadingInitial)
        score = Math.max(score, 90 + firstSpecBonus);
      else if (hasFirst && hasAnyInitial)
        score = Math.max(score, 84 + firstSpecBonus);
      else if (hasFirst && lastTokens.length === 0 && groupScoped)
        score = Math.max(score, 82);
      else if (hasFullLast && firstTokens.some((t) => tokens.includes(t)))
        score = Math.max(score, 80);
      else if (hasPrimaryFirst && (hasExactCompoundInitials || hasLeadingInitial))
        score = Math.max(score, groupScoped ? 83 : 80);
      else if (hasPrimaryFirst && hasAnyInitial)
        score = Math.max(score, groupScoped ? 81 : 80);
      else if (
        firstTokens.some((t) => tokens.includes(t)) &&
        hasLeadingInitial
      )
        score = Math.max(score, groupScoped ? 80 : 70);
      else if (
        hasFirst &&
        isTruncatedInitial &&
        surnameTokens.length > 0 &&
        !hasAnyInitial
      )
        score = Math.max(score, 20);
      else if (hasFullLast || hasFirst) score = Math.max(score, 40);
      return { student, score };
    })
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score);
}
export function distributeByAbility(students, count, similar = false) {
  const sorted = [...students].sort(
    (a, b) => (b.ability_level ?? -1) - (a.ability_level ?? -1),
  );
  const teams = Array.from({ length: count }, () => []);
  sorted.forEach((student, i) => {
    const round = Math.floor(i / count),
      position = i % count;
    const index = similar
      ? Math.min(count - 1, Math.floor((i * count) / sorted.length))
      : round % 2
        ? count - 1 - position
        : position;
    teams[index].push(student);
  });
  return teams;
}
