<script setup>
import { computed, ref, watch, onUnmounted } from "vue";
import {
  ArrowLeft,
  Upload,
  X,
  Image as ImageIcon,
  FileText,
} from "@lucide/vue";
import { preferences } from "../../stores/preferences";
import { listProtectedStudents } from "../../stores/protectedStudents";
import { photoCandidates, parseDelimited, belongsTo } from "../../lib/domain";
import {
  computeClassNumbersByClass,
  formatClassNumber,
  getStudentClassNumber,
} from "../../lib/studentOrder";
import { allRows } from "../../lib/data";
import { supabase } from "../../supabase";
import { userId } from "../../stores/auth";
import Popup from "./Popup.vue";

// Levenshtein distance function for fuzzy string matching
function levenshteinDistance(str1, str2) {
  const m = str1.length;
  const n = str2.length;
  const dp = Array(m + 1)
    .fill(null)
    .map(() => Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (str1[i - 1] === str2[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
  }

  return dp[m][n];
}

function normalizeName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function longestCommonSubstringLength(first, second) {
  let longest = 0;
  const lengths = Array(second.length + 1).fill(0);

  for (let firstIndex = 1; firstIndex <= first.length; firstIndex++) {
    for (let secondIndex = second.length; secondIndex > 0; secondIndex--) {
      if (first[firstIndex - 1] === second[secondIndex - 1]) {
        lengths[secondIndex] = lengths[secondIndex - 1] + 1;
        longest = Math.max(longest, lengths[secondIndex]);
      } else {
        lengths[secondIndex] = 0;
      }
    }
  }

  return longest;
}

function findStudentByFilename(filename, students, options = {}) {
  const candidates = photoCandidates(filename, students, options);
  return candidates[0]?.score >= 80 &&
    candidates[0].score > (candidates[1]?.score || 0)
    ? candidates[0].student
    : null;
}

const emit = defineEmits(["close", "imported", "photos-imported"]);

// Import type selection
const importType = ref(null); // 'students' or 'pictures'

// Students import state (existing)
const rawText = ref("");
const pasteArea = ref(null);
let resizeObserver;
const filePreviews = new Map();
watch(pasteArea, (element) => {
  resizeObserver?.disconnect();
  if (element) {
    resizeObserver = new ResizeObserver(() => {
      preferences.pasteHeight = Math.round(
        element.getBoundingClientRect().height,
      );
    });
    resizeObserver.observe(element);
  }
});
onUnmounted(() => {
  resizeObserver?.disconnect();
  for (const url of filePreviews.values()) URL.revokeObjectURL(url);
});
const loading = ref(false);
const errorMessage = ref("");
const step = ref("paste");
const columnMap = ref({
  group: 0,
  name: 1,
  gender: 2,
  birthDate: 3,
  studentNumber: -1,
  recordNumber: -1,
});

// Pictures import state (new)
const selectedFiles = ref([]);
const selectedClassId = ref(null);
const classes = ref([]);
const pictureStep = ref("select"); // 'select', 'class', 'match', 'upload', 'results'
const matchedStudents = ref([]);
const uploadResults = ref([]);
const studentSearchFilters = ref({}); // Track search text for each unmatched student index
const allStudentsForSearch = ref([]); // All students from DB for search

// Computed title for modal header
const modalTitle = computed(() => {
  if (!importType.value) return "Type d'import";

  if (importType.value === "students") {
    return step.value === "paste" ? "Coller les élèves" : "Vérifier l'import";
  }

  if (importType.value === "pictures") {
    switch (pictureStep.value) {
      case "select":
        return "Sélectionner les photos";
      case "class":
        return "Sélectionner la classe";
      case "match":
        return "Correspondance des élèves";
      case "upload":
        return "Import des photos";
      case "results":
        return "Résultats de l'import";
      default:
        return "Import de photos";
    }
  }

  return "Import";
});

const headers = computed(() => {
  const firstRow = rows.value[0] || [];
  return firstRow.map((value, index) => value || `Colonne ${index + 1}`);
});

const rows = computed(() => {
  try {
    return parseDelimited(rawText.value);
  } catch {
    return [];
  }
});

const dataRows = computed(() => {
  if (rows.value.length === 0) return [];
  const first = rows.value[0].map(normalizeHeader).join(" ");
  const hasHeader =
    first.includes("groupe") ||
    first.includes("nom") ||
    first.includes("prenom");
  return rows.value.slice(hasHeader ? 1 : 0);
});

const classNumbersByClassForImport = ref({});

function formatCandidateStudentMeta(student, contextClassId = null) {
  const cids = student.class_ids?.length
    ? student.class_ids
    : [student.class_id].filter(Boolean);
  const primaryCid =
    (contextClassId && cids.includes(contextClassId) ? contextClassId : null) ||
    cids[0] ||
    null;
  const clsName =
    classes.value.find((c) => c.id === primaryCid)?.name ||
    cids
      .map((id) => classes.value.find((c) => c.id === id)?.name)
      .filter(Boolean)
      .join(", ");
  const num = getStudentClassNumber(
    classNumbersByClassForImport.value,
    student,
    primaryCid,
  );
  const numLabel = num ? `#${formatClassNumber(num)}` : student.record_number || "";
  return [clsName, numLabel].filter(Boolean).join(" · ");
}

// Get filtered students based on search text (prioritizes direct firstname/group/#classe matches and photo's group)
function getFilteredStudents(searchText, contextClassId = null) {
  if (!searchText || searchText.trim().length < 2) {
    return [];
  }

  const norm = (v) =>
    String(v || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();

  const terms = norm(searchText).split(/\s+/).filter(Boolean);
  const scored = [];

  for (const s of allStudentsForSearch.value) {
    const cids = s.class_ids?.length
      ? s.class_ids
      : [s.class_id].filter(Boolean);
    const classNames = cids
      .map((id) => norm(classes.value.find((c) => c.id === id)?.name))
      .filter(Boolean);
    const nums = cids
      .map((id) =>
        formatClassNumber(
          getStudentClassNumber(classNumbersByClassForImport.value, s, id),
        ),
      )
      .filter(Boolean);
    const first = norm(s.firstname);
    const firstWords = first.split(/[^a-z0-9]+/).filter(Boolean);
    const last = norm(s.lastname);
    const custom = norm(s.custom_name);
    const record = norm(s.record_number);

    let totalScore = 0;
    let usedInitialFallback = false;
    let allMatched = true;

    for (const term of terms) {
      const cleanNum = term.replace(/^#/, "");
      if (first === term || firstWords.some((w) => w.startsWith(term))) {
        totalScore += first === term ? 120 : 100;
      } else if (first.includes(term) || custom.includes(term)) {
        totalScore += 75;
      } else if (record && record.includes(term)) {
        totalScore += 90;
      } else if (last.length > 1 && last.includes(term)) {
        totalScore += 85;
      } else if (term.length === 1 && last === term) {
        totalScore += 85;
      } else if (classNames.some((cn) => cn === term || cn.includes(term))) {
        totalScore += 70;
      } else if (
        /^\d+$/.test(cleanNum) &&
        nums.some((n) => parseInt(n, 10) === parseInt(cleanNum, 10))
      ) {
        totalScore += 70;
      } else if (term.length >= 2 && last.length === 1 && term.startsWith(last)) {
        // Loi 25 fallback when typing a full surname against a 1-letter initial
        totalScore += 15;
        usedInitialFallback = true;
      } else {
        allMatched = false;
        break;
      }
    }

    if (!allMatched) continue;
    if (contextClassId && cids.includes(contextClassId)) {
      totalScore += 40;
    }

    scored.push({
      student: s,
      score: totalScore,
      usedInitialFallback,
    });
  }

  const hasDirectSingleTermMatch =
    terms.length === 1 && scored.some((item) => !item.usedInitialFallback);
  const filtered = hasDirectSingleTermMatch
    ? scored.filter((item) => !item.usedInitialFallback)
    : scored;

  return filtered
    .sort(
      (a, b) =>
        b.score - a.score ||
        String(a.student.firstname || "").localeCompare(
          String(b.student.firstname || ""),
          "fr-FR",
          { sensitivity: "base" },
        ),
    )
    .map(({ student }) => ({
      ...student,
      className: formatCandidateStudentMeta(student, contextClassId),
    }));
}

const parsedStudents = computed(() =>
  dataRows.value
    .map((row) => {
      const fullName = row[columnMap.value.name] || "";
      const nameParts = fullName.split(",").map((part) => part.trim());
      const lastname = nameParts.length > 1 ? nameParts[0] : "";
      const firstname =
        nameParts.length > 1 ? nameParts.slice(1).join(", ") : fullName;

      // Parse student number if column is mapped
      let studentNumber = null;
      if (
        columnMap.value.studentNumber >= 0 &&
        row[columnMap.value.studentNumber]
      ) {
        studentNumber = String(row[columnMap.value.studentNumber]).trim();
      }

      return {
        recordNumber:
          columnMap.value.recordNumber >= 0
            ? String(row[columnMap.value.recordNumber] || "").trim()
            : null,
        group: (row[columnMap.value.group] || "").trim(),
        firstname: firstname.trim(),
        lastname: lastname.trim(),
        gender: normalizeGender(row[columnMap.value.gender]),
        birthDate: parseDate(row[columnMap.value.birthDate]),
        studentNumber: studentNumber,
      };
    })
    .filter(
      (student) => student.group && (student.firstname || student.lastname),
    ),
);

const previewRows = computed(() => parsedStudents.value.slice(0, 100));
const groupCount = computed(
  () => new Set(parsedStudents.value.map((student) => student.group)).size,
);

function detectDelimiter(line) {
  if (line.includes("\t")) return "\t";
  if (line.includes(";")) return ";";
  if (line.includes(",")) return ",";
  return null;
}

function normalizeHeader(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

function normalizeGender(value) {
  const gender = String(value || "")
    .trim()
    .toUpperCase();
  return gender === "M" || gender === "F" ? gender : null;
}

function parseDate(value) {
  const input = String(value || "").trim();
  if (!input) return null;
  if (/^\d+(\.\d+)?$/.test(input)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Number(input) * 86400000);
    return date.toISOString().slice(0, 10);
  }
  const match = input.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (match) {
    const year = match[3].length === 2 ? `20${match[3]}` : match[3];
    return `${year}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  }
  return null;
}

function openVerification() {
  errorMessage.value = "";
  try {
    parseDelimited(rawText.value);
  } catch (error) {
    errorMessage.value = error.message;
    return;
  }
  if (parsedStudents.value.length === 0) {
    errorMessage.value = "Aucun élève valide détecté.";
    return;
  }
  step.value = "verify";
}

function backToPaste() {
  if (loading.value) return;
  errorMessage.value = "";
  step.value = "paste";
}

async function importStudents() {
  if (parsedStudents.value.length === 0 || loading.value) return;
  loading.value = true;
  errorMessage.value = "";

  try {
    const { data: existingClasses, error: classLoadError } = await supabase
      .from("tu_classes")
      .select("id, name");
    if (classLoadError) throw classLoadError;

    const classByName = new Map(
      (existingClasses || []).map((cls) => [String(cls.name).trim(), cls]),
    );
    const groups = [
      ...new Set(parsedStudents.value.map((student) => student.group)),
    ];
    const missingGroups = groups.filter((group) => !classByName.has(group));

    if (missingGroups.length > 0) {
      const { data: createdClasses, error: classInsertError } = await supabase
        .from("tu_classes")
        .insert(missingGroups.map((name) => ({ name, user_id: userId.value })))
        .select("id, name");
      if (classInsertError) throw classInsertError;
      for (const cls of createdClasses || [])
        classByName.set(String(cls.name).trim(), cls);
    }

    const studentsToInsert = parsedStudents.value.map((student) => ({
      firstname: student.firstname,
      lastname: student.lastname,
      gender: student.gender,
      birth_date: student.birthDate,
      record_number: student.recordNumber || null,
      student_number: student.studentNumber, // Will be null if not provided
      class_id: classByName.get(student.group)?.id,
      user_id: userId.value,
    }));

    // The server resolves permanent IDs and adds memberships atomically.
    const { data: insertedStudents, error: studentInsertError } =
      await supabase.rpc("tu_import_students", { rows: studentsToInsert });
    if (studentInsertError) throw studentInsertError;

    // Auto-assign student numbers for those without one
    const studentsNeedingNumbers = insertedStudents.filter(
      (s) => !s.student_number,
    );

    if (studentsNeedingNumbers.length > 0) {
      console.log(
        `Auto-assigning student numbers for ${studentsNeedingNumbers.length} students`,
      );

      // Group by class
      const byClass = {};
      for (const student of studentsNeedingNumbers) {
        if (!byClass[student.class_id]) {
          byClass[student.class_id] = [];
        }
        byClass[student.class_id].push(student);
      }

      // For each class, find the max existing student number and assign sequentially
      for (const [classId, students] of Object.entries(byClass)) {
        // Get existing students in this class to find max number
        const { data: existingStudents } = await supabase
          .from("tu_students")
          .select("student_number")
          .eq("class_id", classId)
          .not("student_number", "is", null);

        // Find max existing number
        let maxNumber = 0;
        if (existingStudents && existingStudents.length > 0) {
          const numbers = existingStudents
            .map((s) => parseInt(s.student_number))
            .filter((n) => !isNaN(n));
          if (numbers.length > 0) {
            maxNumber = Math.max(...numbers);
          }
        }

        console.log(`Class ${classId}: Starting from ${maxNumber + 1}`);

        // Assign sequential numbers
        for (let i = 0; i < students.length; i++) {
          const newNumber = String(maxNumber + i + 1).padStart(2, "0");

          const { error: updateError } = await supabase
            .from("tu_students")
            .update({ student_number: newNumber })
            .eq("id", students[i].id);

          if (updateError) {
            console.error(
              `Failed to update student number for ${students[i].id}:`,
              updateError,
            );
          } else {
            const { error: membershipError } = await supabase
              .from("tu_student_classes")
              .update({ student_number: newNumber })
              .eq("student_id", students[i].id)
              .eq("class_id", classId);
            if (membershipError) throw membershipError;
            console.log(
              `Assigned number ${newNumber} to student ${students[i].id}`,
            );
          }
        }
      }
    }

    rawText.value = "";
    step.value = "paste";
    emit("imported");
  } catch (error) {
    const details = [error?.message, error?.details, error?.hint, error?.code]
      .filter(Boolean)
      .join(" | ");
    console.error("Student import failed:", {
      message: error?.message,
      details: error?.details,
      hint: error?.hint,
      code: error?.code,
    });
    errorMessage.value = details || "Erreur lors de l'import. Réessayez.";
  } finally {
    loading.value = false;
  }
}

// ── Picture Import Functions ──────────────────────────

async function loadClasses() {
  try {
    const { data, error } = await supabase
      .from("tu_classes")
      .select("id, name")
      .order("name");
    if (error) throw error;
    classes.value = data || [];
  } catch (err) {
    console.error("Failed to load classes:", err);
    errorMessage.value = "Erreur lors du chargement des classes.";
  }
}

function handleFileSelect(event) {
  const files = Array.from(event.target.files || []).filter((file) => {
    const ext = file.name.split(".").pop().toLowerCase();
    return ["jpg", "jpeg", "png"].includes(ext);
  });
  selectedFiles.value = files;
}

function handleFileDrop(event) {
  const files = Array.from(event.dataTransfer.files || []).filter((file) => {
    const ext = file.name.split(".").pop().toLowerCase();
    return ["jpg", "jpeg", "png"].includes(ext);
  });
  selectedFiles.value = files;
}

function getFilePreview(file) {
  if (!filePreviews.has(file))
    filePreviews.set(file, URL.createObjectURL(file));
  return filePreviews.get(file);
}

function stripGroupPrefixLabel(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^(gr|groupe|classe)\.?\s*[-_]?\s*/i, "");
}

function normalizeNumericGroupCode(value) {
  const s = stripGroupPrefixLabel(value);
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : "";
}

function findMatchingClassByPrefix(prefix) {
  if (!prefix) return null;
  const clean = String(prefix).trim().toLowerCase();
  const stripped = stripGroupPrefixLabel(clean);
  const numeric = normalizeNumericGroupCode(clean);
  return (
    classes.value.find(
      (c) => String(c.name).trim().toLowerCase() === clean,
    ) ||
    classes.value.find(
      (c) => stripGroupPrefixLabel(c.name) === stripped && stripped.length > 0,
    ) ||
    (numeric
      ? classes.value.find(
          (c) => normalizeNumericGroupCode(c.name) === numeric,
        )
      : null) ||
    null
  );
}

function parseFilename(filename) {
  const nameWithoutExt = filename.replace(/\.[^/.]+$/, "").trim();

  // 1. Try format: "XXX-NN", "XXX_NN", "XXX-0NN" (group + #classe)
  const classNumberMatch = nameWithoutExt.match(/^([a-zA-Z0-9-]+)[-_]0*(\d+)$/);
  if (classNumberMatch && findMatchingClassByPrefix(classNumberMatch[1])) {
    const cls = findMatchingClassByPrefix(classNumberMatch[1]);
    return {
      type: "class-number",
      classIdentifier: cls.name,
      classId: cls.id,
      studentNumber: String(parseInt(classNumberMatch[2], 10)),
    };
  }

  // 2. Try format: "xxx_nom_prénom" (where xxx matches a group name like 101)
  const underscoreParts = nameWithoutExt
    .split("_")
    .map((p) => p.trim())
    .filter(Boolean);
  if (underscoreParts.length >= 2) {
    const cls = findMatchingClassByPrefix(underscoreParts[0]);
    if (cls) {
      const restName = underscoreParts.slice(1).join("_");
      return {
        type: "group-name",
        classIdentifier: cls.name,
        classId: cls.id,
        surnamePart: underscoreParts[1] || "",
        firstnamePart:
          underscoreParts.length >= 3
            ? underscoreParts.slice(2).join(" ")
            : "",
        restFilename: restName,
      };
    }
    if (
      underscoreParts.length >= 3 &&
      /^\d{2,4}$/.test(underscoreParts[0]) &&
      classes.value.length > 0
    ) {
      return {
        type: "unknown-group-name",
        classIdentifier: underscoreParts[0],
        surnamePart: underscoreParts[1] || "",
        firstnamePart: underscoreParts.slice(2).join(" "),
        restFilename: underscoreParts.slice(1).join("_"),
      };
    }
  }

  // 3. Try format with comma: "Lastname, Firstname" or "Firstname, Lastname"
  if (nameWithoutExt.includes(",")) {
    const parts = nameWithoutExt
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 2) {
      return {
        type: "comma-name",
        part1: parts[0],
        part2: parts[1],
      };
    }
  }

  // 4. Try format: "Lastname_Firstname" or "Firstname_Lastname" or other separators
  const parts = nameWithoutExt.split(/[_\s-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return {
      type: "name",
      part1: parts[0],
      part2: parts.slice(1).join(" "),
    };
  } else if (parts.length === 1) {
    return {
      type: "single-name",
      name: parts[0],
    };
  }

  return { type: "unknown", raw: nameWithoutExt };
}

async function matchStudentsToPictures() {
  loading.value = true;
  errorMessage.value = "";

  try {
    console.log(
      "🔍 Starting student matching for",
      selectedFiles.value.length,
      "files",
    );

    if (classes.value.length === 0) {
      await loadClasses();
    }

    const [rawStudents, memberships, protectedList] = await Promise.all([
      allRows(() => supabase.from("tu_students").select("*").order("id")),
      allRows(() =>
        supabase
          .from("tu_student_classes")
          .select("*")
          .order("student_id")
          .order("class_id"),
      ),
      listProtectedStudents().catch(() => null),
    ]);

    const surnameOrderById = new Map(
      (protectedList || []).map((p) => [p.id, p.surname_order]),
    );
    const students = (rawStudents || []).map((s) => ({
      ...s,
      surname_order: surnameOrderById.get(s.id) ?? s.surname_order,
      class_ids: memberships
        .filter((m) => m.student_id === s.id)
        .map((m) => m.class_id),
      class_numbers: Object.fromEntries(
        memberships
          .filter((m) => m.student_id === s.id)
          .map((m) => [m.class_id, m.student_number]),
      ),
    }));

    const classNumMap = computeClassNumbersByClass(students, classes.value);
    classNumbersByClassForImport.value = classNumMap;
    allStudentsForSearch.value = students;

    const matched = [];
    const unmatched = [];

    for (const file of selectedFiles.value) {
      const parsed = parseFilename(file.name);

      let studentMatch = null;
      let candidates = [];

      if (parsed.type === "class-number") {
        const classPool = students.filter((s) => belongsTo(s, parsed.classId));
        const targetNum = parseInt(parsed.studentNumber, 10);
        const numberMatches = classPool.filter((s) => {
          const explicitRaw =
            s.class_numbers?.[parsed.classId] ??
            (s.class_id === parsed.classId ? s.student_number : null);
          const explicitNum = parseInt(explicitRaw, 10);
          if (Number.isFinite(explicitNum)) return explicitNum === targetNum;
          return classNumMap[parsed.classId]?.[s.id] === targetNum;
        });
        candidates = numberMatches.map((student) => ({ student, score: 100 }));
        studentMatch = numberMatches.length === 1 ? numberMatches[0] : null;
      } else if (parsed.type === "group-name") {
        // Format xxx_nom_prénom.jpg → restrict matching strictly to group xxx!
        const classPool = students.filter((s) => belongsTo(s, parsed.classId));
        const pool = classPool.length > 0 ? classPool : students;
        const scopedOpts = { groupScoped: classPool.length > 0 };
        candidates = photoCandidates(parsed.restFilename, pool, scopedOpts);
        studentMatch = findStudentByFilename(
          parsed.restFilename,
          pool,
          scopedOpts,
        );
      } else if (parsed.type === "unknown-group-name") {
        // Unlisted group/homeroom prefix (e.g. foyer 012_xx-yyy_Emma.jpg while student is in PE group 402):
        // match by stripped restFilename across known students when there is a unique unambiguous match.
        const exactRecordMatch = students.find(
          (s) =>
            String(s.record_number || "").trim() === parsed.classIdentifier,
        );
        candidates = photoCandidates(parsed.restFilename, students);
        studentMatch =
          exactRecordMatch ||
          findStudentByFilename(parsed.restFilename, students);
      } else {
        candidates = photoCandidates(file.name, students);
        studentMatch = findStudentByFilename(file.name, students);
      }

      if (studentMatch) {
        matched.push({
          file,
          student: studentMatch,
          allCandidates: candidates,
          candidates: candidates.slice(0, 6),
          parsed,
          manualMatch: false,
        });
      } else {
        unmatched.push({
          file,
          student: null,
          allCandidates: candidates,
          candidates: candidates.slice(0, 6),
          parsed,
          manualMatch: false,
        });
      }
    }

    // Resolve collisions when 2+ files provisionally matched the same student
    // (e.g. 402_Tremblay_Emma -> Emma T, and 402_Tremblay-Charron_Emma -> Emma T before Emma C):
    // if exactly one colliding file has NO other >=80 candidate, it keeps the student while others re-resolve.
    const byMatchedStudent = new Map();
    for (const m of matched) {
      const list = byMatchedStudent.get(m.student.id) || [];
      list.push(m);
      byMatchedStudent.set(m.student.id, list);
    }
    for (const [, group] of byMatchedStudent.entries()) {
      if (group.length <= 1) continue;
      const strictlySingleOption = group.filter(
        (m) => (m.allCandidates || []).filter((c) => c.score >= 80).length === 1,
      );
      const keeper =
        strictlySingleOption.length === 1 ? strictlySingleOption[0] : null;
      for (const m of group) {
        if (m === keeper) continue;
        const idx = matched.indexOf(m);
        if (idx !== -1) matched.splice(idx, 1);
        m.student = null;
        unmatched.push(m);
      }
    }

    // Elimination pass: if an unmatched file has a unique unclaimed >=80 top candidate
    // (such as Emma C after Emma T was claimed above) and no other unmatched file contests it, assign it!
    const claimedStudentIds = new Set(matched.map((m) => m.student.id));
    let progress = true;
    while (progress) {
      progress = false;
      const proposals = new Map();
      for (const item of unmatched) {
        if (item.student) continue;
        const avail = (item.allCandidates || item.candidates || []).filter(
          (c) => !claimedStudentIds.has(c.student.id),
        );
        if (
          avail[0]?.score >= 80 &&
          avail[0].score > (avail[1]?.score || 0)
        ) {
          const sid = avail[0].student.id;
          const list = proposals.get(sid) || [];
          list.push({ item, student: avail[0].student });
          proposals.set(sid, list);
        }
      }
      for (const [sid, list] of proposals.entries()) {
        if (list.length === 1) {
          const { item, student } = list[0];
          item.student = student;
          matched.push(item);
          const uIdx = unmatched.indexOf(item);
          if (uIdx !== -1) unmatched.splice(uIdx, 1);
          claimedStudentIds.add(sid);
          progress = true;
        }
      }
    }

    // Second pass: if two homonyms in the SAME group tied (e.g. two "Alex B" in 101:
    // 101_Beaulieu_Alex.jpg and 101_Bouchard_Alex.jpg), and ALL tied files for those
    // students are present in this batch, resolve 1-to-1 using alphabetical surname vs #classe!
    const tieGroups = new Map();
    for (const item of unmatched) {
      if (item.parsed.type !== "group-name" || !item.parsed.surnamePart) continue;
      const topScore = item.candidates?.[0]?.score || 0;
      if (topScore < 80) continue;
      const tiedTop = item.candidates
        .filter((c) => c.score === topScore && !claimedStudentIds.has(c.student.id))
        .map((c) => c.student);
      if (tiedTop.length < 2) continue;
      const sortedIds = tiedTop
        .map((s) => s.id)
        .sort()
        .join(",");
      const key = `${item.parsed.classId}::${sortedIds}`;
      if (!tieGroups.has(key)) {
        tieGroups.set(key, {
          classId: item.parsed.classId,
          students: tiedTop,
          items: [],
        });
      }
      tieGroups.get(key).items.push(item);
    }

    const resolvedFromUnmatched = new Set();
    for (const group of tieGroups.values()) {
      if (group.items.length === group.students.length) {
        const orderedItems = [...group.items].sort((a, b) =>
          a.parsed.restFilename.localeCompare(b.parsed.restFilename, "fr-FR", {
            sensitivity: "base",
          }),
        );
        const orderedStudents = [...group.students].sort(
          (a, b) =>
            (classNumMap[group.classId]?.[a.id] ?? 9999) -
            (classNumMap[group.classId]?.[b.id] ?? 9999),
        );
        orderedItems.forEach((item, idx) => {
          item.student = orderedStudents[idx];
          matched.push(item);
          resolvedFromUnmatched.add(item);
          claimedStudentIds.add(orderedStudents[idx].id);
        });
      }
    }

    const remainingUnmatched = unmatched.filter(
      (item) => !resolvedFromUnmatched.has(item),
    );

    matchedStudents.value = [...matched, ...remainingUnmatched];
    pictureStep.value = "match";
  } catch (err) {
    console.error("Failed to match students:", err);
    errorMessage.value = "Erreur lors de la correspondance des élèves.";
  } finally {
    loading.value = false;
  }
}

function updateManualMatch(index, studentId) {
  if (studentId !== "" && studentId != null) {
    // Find the full student object from allStudentsForSearch
    const student = allStudentsForSearch.value.find(
      (s) => String(s.id) === String(studentId),
    );
    if (student) {
      matchedStudents.value[index].student = student;
      matchedStudents.value[index].manualMatch = true;
      delete studentSearchFilters.value[index];
      console.log("✅ Manually matched:", student.firstname, student.lastname);
    }
  }
}

function removeStudentMatch(index) {
  matchedStudents.value[index].student = null;
  matchedStudents.value[index].manualMatch = false;
  // Clear the search filter for this index
  delete studentSearchFilters.value[index];
  console.log("❌ Removed student match at index", index);
}

async function compressImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();

    reader.onload = (e) => {
      img.src = e.target.result;
    };

    img.onload = () => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");

      // Calculate new dimensions (256px width, maintain aspect ratio)
      const maxWidth = 256;
      const scale = maxWidth / img.width;
      const newWidth = maxWidth;
      const newHeight = img.height * scale;

      canvas.width = newWidth;
      canvas.height = newHeight;

      // Draw and compress
      ctx.drawImage(img, 0, 0, newWidth, newHeight);

      // Convert to JPG at 40% quality
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(
              new File([blob], `${file.name}.jpg`, { type: "image/jpeg" }),
            );
          } else {
            reject(new Error("Compression failed"));
          }
        },
        "image/jpeg",
        0.4,
      );
    };

    img.onerror = () => reject(new Error("Failed to load image"));
    reader.readAsDataURL(file);
  });
}

async function uploadPictures() {
  const studentsToUpload = matchedStudents.value.filter((m) => m.student);

  if (studentsToUpload.length === 0) {
    errorMessage.value = "Aucun élève sélectionné pour l'import.";
    return;
  }

  loading.value = true;
  errorMessage.value = "";
  uploadResults.value = [];

  try {
    for (const match of studentsToUpload) {
      try {
        // Compress image
        const compressedFile = await compressImage(match.file);

        // Get a short-lived PUT URL from the PHP backend.
        // Use /api/ prefix for local dev (proxied by Vite), full path for production
        const apiUrl = import.meta.env.DEV
          ? "/api/generate-presigned-url.php"
          : import.meta.env.BASE_URL + "api/generate-presigned-url.php";

        const signatureData = new FormData();
        signatureData.append("studentId", match.student.id);
        signatureData.append("filename", compressedFile.name);
        signatureData.append("content_type", compressedFile.type);

        const response = await fetch(apiUrl, {
          method: "POST",
          body: signatureData,
        });

        const responseData = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(
            responseData?.error ||
              `Failed to get upload URL: ${response.statusText}`,
          );
        }

        const { success, url, filename, publicUrl } = responseData || {};
        if (!success || !url || !filename || !publicUrl) {
          throw new Error("Invalid upload URL response");
        }

        console.log("Upload URL response:", {
          studentId: match.student.id,
          filename,
          publicUrl: publicUrl,
        });

        // The signed Content-Type must match the header sent with the PUT.
        const uploadResponse = await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": compressedFile.type },
          body: compressedFile,
        });

        if (!uploadResponse.ok && uploadResponse.status !== 204) {
          throw new Error(`Upload failed: ${uploadResponse.statusText}`);
        }

        // Update student record with photo URL
        console.log("Updating student photo_url:", {
          studentId: match.student.id,
          studentName: `${match.student.firstname} ${match.student.lastname}`,
          publicUrl: publicUrl,
        });

        const { error: updateError, data: updateData } = await supabase
          .from("tu_students")
          .update({ photo_url: publicUrl })
          .eq("id", match.student.id)
          .select();

        if (updateError) {
          console.error("Failed to update photo_url in Supabase:", updateError);
          throw updateError;
        }

        console.log("Successfully updated photo_url for student:", updateData);

        uploadResults.value.push({
          student: match.student,
          file: match.file,
          success: true,
          url: publicUrl,
        });
      } catch (err) {
        console.error(`Failed to upload photo for ${match.file.name}:`, err);
        uploadResults.value.push({
          student: match.student,
          file: match.file,
          success: false,
          error: err.message,
        });
      }
    }

    pictureStep.value = "results";
    if (uploadResults.value.some((result) => result.success)) {
      emit("photos-imported");
    }
  } catch (err) {
    console.error("Upload failed:", err);
    errorMessage.value = "Erreur lors de l'import des photos.";
  } finally {
    loading.value = false;
  }
}

function resetPictureImport() {
  selectedFiles.value = [];
  selectedClassId.value = null;
  matchedStudents.value = [];
  uploadResults.value = [];
  pictureStep.value = "select";
  errorMessage.value = "";
  emit("close");
}

function close() {
  if (loading.value) return;

  if (importType.value === "pictures") {
    resetPictureImport();
  } else {
    rawText.value = "";
    errorMessage.value = "";
    step.value = "paste";
  }

  importType.value = null;
  emit("close");
}
</script>

<template>
  <Popup :show="true" title="" @close="close">
    <div class="student-import-content">
      <!-- Import Type Selection -->
      <div v-if="!importType" class="import-type-selection">
        <p class="import-type-description">
          Choisissez le type d'import que vous souhaitez effectuer :
        </p>
        <div class="import-type-options">
          <button class="import-type-option" @click="importType = 'students'">
            <FileText :size="48" />
            <span>Importer des élèves (CSV)</span>
            <small>Coller des données depuis Excel</small>
          </button>
          <button
            class="import-type-option"
            @click="
              importType = 'pictures';
              loadClasses();
            "
          >
            <ImageIcon :size="48" />
            <span>Importer des photos</span>
            <small>Photos d'élèves par lots</small>
          </button>
        </div>
      </div>

      <!-- Students Import (existing) -->
      <div v-else-if="importType === 'students'">
        <div v-if="step === 'paste'" class="student-import-paste-step">
          <label class="student-import-label" for="student-import-text"
            >Collez les lignes copiées depuis Excel</label
          >
          <textarea
            id="student-import-text"
            v-model="rawText"
            class="student-import-textarea"
            ref="pasteArea"
            :style="{ height: `${preferences.pasteHeight}px` }"
            autofocus
            placeholder="Groupe\tNom de l'élève\tSexe\tDate de naissance"
          ></textarea>
        </div>

        <div v-else class="student-import-verify-step">
          <div class="student-import-mapping">
            <div
              v-for="field in [
                { key: 'group', label: 'Groupe' },
                { key: 'name', label: 'Nom de l\'élève' },
                { key: 'studentNumber', label: 'Numéro (optionnel)' },
                { key: 'recordNumber', label: 'Fiche permanente (optionnel)' },
                { key: 'gender', label: 'Sexe' },
                { key: 'birthDate', label: 'Date de naissance' },
              ]"
              :key="field.key"
              class="student-import-field"
            >
              <label :for="`import-${field.key}`">{{ field.label }}</label>
              <PopupSelect
                :id="`import-${field.key}`"
                v-model.number="columnMap[field.key]"
              >
                <option
                  v-for="(header, index) in headers"
                  :key="index"
                  :value="index"
                >
                  {{ header }}
                </option>
                <option :value="-1">Ignorer</option>
              </PopupSelect>
            </div>
          </div>

          <div v-if="previewRows.length > 0" class="student-import-preview">
            <div class="student-import-summary">
              {{ parsedStudents.length }} élève(s), {{ groupCount }} classe(s)
            </div>
            <div class="student-import-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Groupe</th>
                    <th>N°</th>
                    <th>Nom de l'élève</th>
                    <th>Sexe</th>
                    <th>Date de naissance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(student, index) in previewRows" :key="index">
                    <td>{{ student.group }}</td>
                    <td>{{ student.studentNumber || "—" }}</td>
                    <td>{{ student.firstname }} {{ student.lastname }}</td>
                    <td>{{ student.gender || "-" }}</td>
                    <td>{{ student.birthDate || "-" }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <p v-if="errorMessage" class="student-import-error">
          {{ errorMessage }}
        </p>

        <div class="student-import-actions">
          <button
            v-if="step === 'verify'"
            class="student-import-back"
            :disabled="loading"
            @click="backToPaste"
          >
            <ArrowLeft :size="18" /> Retour
          </button>
          <button
            v-else
            class="student-import-cancel"
            :disabled="loading"
            @click="close"
          >
            Annuler
          </button>
          <button
            v-if="step === 'paste'"
            class="student-import-submit"
            :disabled="loading || !rawText.trim()"
            @click="openVerification"
          >
            Vérifier
          </button>
          <button
            v-else
            class="student-import-submit"
            :disabled="loading || parsedStudents.length === 0"
            @click="importStudents"
          >
            <Upload :size="18" />{{ loading ? "Import…" : "Importer" }}
          </button>
        </div>
      </div>

      <!-- Pictures Import -->
      <div v-else-if="importType === 'pictures'">
        <!-- Step 1: Select files -->
        <div v-if="pictureStep === 'select'" class="picture-import-step">
          <label class="student-import-label"
            >Sélectionnez les photos (JPG/PNG)</label
          >
          <div
            v-if="selectedFiles.length === 0"
            class="file-drop-zone"
            @dragover.prevent
            @drop.prevent="handleFileDrop"
          >
            <input
              type="file"
              id="picture-files"
              multiple
              accept=".jpg,.jpeg,.png"
              @change="handleFileSelect"
              class="file-input"
            />
            <label for="picture-files" class="file-drop-label">
              <ImageIcon :size="48" />
              <span>Cliquez ou glissez-déposez les fichiers ici</span>
              <small>JPG et PNG (ex. 101_Nom_Prénom.jpg)</small>
            </label>
          </div>
          <div v-if="selectedFiles.length > 0" class="selected-files-preview">
            <p>{{ selectedFiles.length }} fichier(s) sélectionné(s)</p>
            <ul>
              <li v-for="(file, idx) in selectedFiles.slice(0, 5)" :key="idx">
                {{ file.name }}
              </li>
              <li v-if="selectedFiles.length > 5">
                ... et {{ selectedFiles.length - 5 }} autre(s)
              </li>
            </ul>
            <!-- Thumbnails -->
            <div class="thumbnail-grid">
              <div
                v-for="(file, idx) in selectedFiles.slice(0, 20)"
                :key="idx"
                class="thumbnail-item"
              >
                <img :src="getFilePreview(file)" :alt="file.name" />
                <span class="thumbnail-name">{{ file.name }}</span>
              </div>
              <div v-if="selectedFiles.length > 20" class="thumbnail-more">
                +{{ selectedFiles.length - 20 }} plus
              </div>
            </div>
          </div>
        </div>

        <!-- Step 2: Match students (auto-detect, no class selection) -->
        <div
          v-else-if="pictureStep === 'match'"
          class="picture-import-step picture-match-step"
        >
          <div class="match-list">
            <div
              v-for="(match, index) in matchedStudents"
              :key="index"
              class="match-item"
              :class="{ matched: match.student, unmatched: !match.student }"
            >
              <!-- Thumbnail -->
              <div class="match-thumbnail">
                <img :src="getFilePreview(match.file)" :alt="match.file.name" />
              </div>
              <div class="match-file-info">
                <span class="match-filename">{{ match.file.name }}</span>
                <span
                  v-if="match.parsed.type === 'class-number'"
                  class="match-hint"
                >
                  Groupe {{ match.parsed.classIdentifier }} · #{{
                    match.parsed.studentNumber
                  }}
                </span>
                <span
                  v-else-if="match.parsed.type === 'group-name'"
                  class="match-hint"
                >
                  Groupe {{ match.parsed.classIdentifier }} ·
                  {{ match.parsed.surnamePart }} {{ match.parsed.firstnamePart }}
                </span>
                <span
                  v-else-if="match.parsed.type === 'unknown-group-name'"
                  class="match-hint"
                >
                  Préfixe {{ match.parsed.classIdentifier }} ·
                  {{ match.parsed.surnamePart }} {{ match.parsed.firstnamePart }}
                </span>
                <span
                  v-else-if="
                    match.parsed.type === 'comma-name' ||
                    match.parsed.type === 'name'
                  "
                  class="match-hint"
                >
                  Noms: "{{ match.parsed.part1 }}" et "{{ match.parsed.part2 }}"
                </span>
                <span
                  v-else-if="match.parsed.type === 'single-name'"
                  class="match-hint"
                >
                  Nom: {{ match.parsed.name }}
                </span>
              </div>
              <div
                class="match-student-info"
                :class="{ 'is-unmatched': !match.student }"
              >
                <div
                  v-if="!match.student && match.candidates?.length"
                  class="match-candidate-picker"
                >
                  <PopupSelect
                    :value="''"
                    @change="updateManualMatch(index, $event.target.value)"
                  >
                    <option value="">
                      Suggestions ({{ match.candidates.length }})…
                    </option>
                    <option
                      v-for="candidate in match.candidates"
                      :key="candidate.student.id"
                      :value="candidate.student.id"
                    >
                      {{ candidate.student.firstname }}
                      {{ candidate.student.lastname }} ·
                      {{
                        formatCandidateStudentMeta(
                          candidate.student,
                          match.parsed?.classId,
                        )
                      }}
                    </option>
                  </PopupSelect>
                </div>
                <template v-if="match.student">
                  <span class="match-success"
                    >✓ {{ match.student.firstname }}
                    {{ match.student.lastname }}
                    <small
                      v-if="
                        formatCandidateStudentMeta(
                          match.student,
                          match.parsed?.classId,
                        )
                      "
                      class="match-success-meta"
                      >({{
                        formatCandidateStudentMeta(
                          match.student,
                          match.parsed?.classId,
                        )
                      }})</small
                    ></span
                  >
                  <button
                    class="remove-match-button"
                    title="Retirer l'élève et rechercher un autre"
                    @click="removeStudentMatch(index)"
                  >
                    <X :size="16" />
                  </button>
                </template>
                <template v-else>
                  <div class="student-search-container">
                    <input
                      type="text"
                      class="student-search-input"
                      placeholder="Rechercher un élève..."
                      :value="studentSearchFilters[index] || ''"
                      @input="studentSearchFilters[index] = $event.target.value"
                    />
                    <div
                      v-if="
                        getFilteredStudents(
                          studentSearchFilters[index],
                          match.parsed?.classId,
                        ).length > 0
                      "
                      class="student-search-results"
                    >
                      <div
                        v-for="student in getFilteredStudents(
                          studentSearchFilters[index],
                          match.parsed?.classId,
                        )"
                        :key="student.id"
                        class="student-search-result-item"
                        @click="updateManualMatch(index, student.id)"
                      >
                        <span class="student-name"
                          >{{ student.firstname }} {{ student.lastname }}</span
                        >
                        <span v-if="student.className" class="student-class">{{
                          student.className
                        }}</span>
                      </div>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </div>
        </div>

        <!-- Step 4: Upload results -->
        <div v-else-if="pictureStep === 'results'" class="picture-import-step">
          <div class="upload-results">
            <h3>Résultats de l'import</h3>
            <div class="results-summary">
              <p>
                Succès: {{ uploadResults.filter((r) => r.success).length }} |
                Échecs: {{ uploadResults.filter((r) => !r.success).length }}
              </p>
            </div>
            <div class="results-list">
              <div
                v-for="(result, index) in uploadResults"
                :key="index"
                class="result-item"
                :class="{ success: result.success, failed: !result.success }"
              >
                <span>{{ result.file.name }}</span>
                <span v-if="result.success">✓ Importé</span>
                <span v-else class="error-text">✗ {{ result.error }}</span>
              </div>
            </div>
          </div>
        </div>

        <p v-if="errorMessage" class="student-import-error">
          {{ errorMessage }}
        </p>

        <div class="student-import-actions">
          <button
            v-if="pictureStep === 'match'"
            class="student-import-back"
            :disabled="loading"
            @click="pictureStep = 'select'"
          >
            <ArrowLeft :size="18" /> Retour
          </button>
          <button
            v-else-if="pictureStep !== 'results'"
            class="student-import-cancel"
            :disabled="loading"
            @click="resetPictureImport"
          >
            Annuler
          </button>
          <button
            v-if="pictureStep === 'select'"
            class="student-import-submit"
            :disabled="loading || selectedFiles.length === 0"
            @click="matchStudentsToPictures"
          >
            Correspondre les élèves
          </button>
          <button
            v-else-if="pictureStep === 'match'"
            class="student-import-submit"
            :disabled="
              loading || matchedStudents.filter((m) => m.student).length === 0
            "
            @click="uploadPictures"
          >
            <Upload :size="18" />{{ loading ? "Import…" : "Importer" }}
          </button>
          <button
            v-else-if="pictureStep === 'results'"
            class="student-import-submit"
            @click="close"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  </Popup>
</template>

<style scoped>
.student-import-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.student-import-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}
.student-import-paste-step,
.student-import-verify-step {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}
.student-import-paste-step .student-import-label {
  flex: 0 0 auto;
}
.student-import-mapping {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.55rem;
  margin-top: 0.9rem;
}
.student-import-field select {
  padding: 0.5rem;
  font-size: 0.8rem;
}
.student-import-preview {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  margin-top: 1rem;
}
.student-import-summary {
  margin-bottom: 0.45rem;
  font-size: 0.82rem;
  font-weight: 700;
}
.student-import-table-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 9px;
}
.student-import-table-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.78rem;
  background: var(--surface);
}
.student-import-table-wrap th,
.student-import-table-wrap td {
  padding: 0.45rem 0.55rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  text-align: left;
}
.student-import-table-wrap th {
  position: sticky;
  top: 0;
  background: var(--surface);
}
.student-import-empty,
.student-import-error {
  font-size: 0.82rem;
  opacity: 0.8;
}
.student-import-error {
  color: var(--danger);
}
.student-import-actions {
  flex: 0 0 auto;
  justify-content: flex-end;
  margin-top: 1rem;
  position: sticky;
  bottom: 0;
  background: var(--surface);
  padding-top: 1rem;
  border-top: 1px solid var(--border-color);
  z-index: 10;
}
.student-import-cancel {
  background: var(--surface-muted);
  color: var(--text-light);
}
.student-import-submit {
  background: var(--accent);
  color: #ffffff;
  font-weight: 700;
}
.student-import-submit:disabled,
.student-import-cancel:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
@media (max-width: 700px) {
  .student-import-modal {
    width: 94%;
    height: 88%;
    max-height: 88%;
  }

  .student-import-mapping {
    grid-template-columns: 1fr 1fr;
  }

  .match-item {
    flex-wrap: wrap;
  }

  .match-student-info.is-unmatched {
    width: 100%;
  }
}

/* Import Type Selection */
.import-type-selection {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2rem;
}

.import-type-description {
  font-size: 1.1rem;
  color: var(--text-muted);
  text-align: center;
}

.import-type-options {
  display: flex;
  gap: 2rem;
  flex-wrap: wrap;
  justify-content: center;
}

.import-type-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  padding: 2rem 2.5rem;
  border: 2px solid var(--border-color);
  border-radius: 16px;
  background: var(--surface-muted);
  color: var(--text-light);
  cursor: pointer;
  transition: all 0.2s;
  min-width: 200px;
}

.import-type-option:focus-visible {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--surface));
  transform: translateY(-2px);
}

.import-type-option span {
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--text-light);
}

.import-type-option small {
  font-size: 0.85rem;
  color: var(--text-muted);
  text-align: center;
}

/* Picture Import Steps */
.picture-import-step {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-height: calc(80vh - 200px);
}

/* File Drop Zone */
.file-drop-zone {
  position: relative;
  border: 2px dashed var(--border-color);
  border-radius: 12px;
  padding: 3rem 2rem;
  text-align: center;
  transition: all 0.2s;
  background: var(--surface-muted);
  color: var(--text-light);
  flex-shrink: 0;
}

.file-drop-zone:focus-visible {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--surface));
}

.file-input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.file-drop-label {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  pointer-events: none;
  color: var(--text-light);
}

.file-drop-label span {
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--text-light);
}

.file-drop-label small {
  font-size: 0.85rem;
  color: var(--text-muted);
}

.selected-files-preview {
  margin-top: 1rem;
  padding: 1rem;
  background: var(--surface-muted);
  color: var(--text-light);
  border-radius: 8px;
  overflow: visible;
  max-height: 500px;
  overflow-y: auto;
}

.selected-files-preview p {
  font-weight: 600;
  margin-bottom: 0.5rem;
  color: var(--text-light);
}

.selected-files-preview ul {
  list-style: none;
  padding: 0;
  margin: 0;
  font-size: 0.9rem;
  color: var(--text-muted);
  display: none; /* Hide text list, show thumbnails instead */
}

/* Thumbnail Grid */
.thumbnail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: 10px;
  margin-top: 1rem;
  max-height: 350px;
  overflow-y: auto;
  padding: 8px;
}

.thumbnail-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px;
  background: var(--surface);
  border: 1px solid color-mix(in srgb, var(--border-color) 45%, transparent);
  border-radius: 8px;
  min-width: 0;
}

.thumbnail-item img {
  width: 100%;
  height: 80px;
  object-fit: cover;
  border-radius: 6px;
  background: var(--photo-placeholder-bg);
}

.thumbnail-name {
  font-size: 0.7rem;
  color: var(--text-muted);
  text-align: center;
  word-break: break-word;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thumbnail-more {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 80px;
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-light);
  background: var(--surface);
  border-radius: 8px;
}

/* Class Select */
.student-import-select {
  width: 100%;
  padding: 0.75rem 1rem;
  border: 1.5px solid var(--input-border);
  border-radius: 8px;
  font-size: 1rem;
  background: var(--input-surface);
  color: var(--text-light);
  cursor: pointer;
}

.student-import-select:focus {
  outline: none;
  border-color: var(--accent);
}

/* Match List */
.picture-match-step {
  gap: 0.75rem;
  height: 100vh;
  padding-bottom: 180px;
}

.match-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.match-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
  border-radius: 10px;
  background: var(--surface-muted);
  border: 1.5px solid var(--border-color);
  overflow: visible;
}

.match-item:focus-within {
  z-index: 30;
}

.match-thumbnail {
  flex-shrink: 0;
  width: 60px;
  height: 60px;
  border-radius: 6px;
  overflow: hidden;
  background: var(--photo-placeholder-bg);
}

.match-thumbnail img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.match-item.matched {
  background: color-mix(in srgb, #2ea043 16%, var(--surface));
  border-color: color-mix(in srgb, #2ea043 60%, var(--border-color));
}

.match-item.unmatched {
  background: color-mix(in srgb, #e38600 15%, var(--surface));
  border-color: color-mix(in srgb, #e38600 65%, var(--border-color));
}

.match-file-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.match-filename {
  font-weight: 600;
  color: var(--text-light);
  overflow-wrap: anywhere;
}

.match-hint {
  font-size: 0.85rem;
  color: var(--text-muted);
  font-style: italic;
}

.match-student-info {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.match-student-info.is-unmatched {
  flex-direction: column;
  align-items: stretch;
  width: min(310px, 48%);
  flex-shrink: 0;
  gap: 0.45rem;
}

.match-candidate-picker :deep(.popup-select) {
  width: 100%;
}

.match-success {
  color: color-mix(in srgb, #2ea043 65%, var(--text-light));
  font-weight: 700;
}

.match-success-meta {
  font-weight: 500;
  color: var(--text-muted);
  margin-left: 0.25rem;
}

.remove-match-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.35rem;
  border: none;
  border-radius: 6px;
  background: color-mix(in srgb, var(--danger) 16%, transparent);
  color: var(--danger);
  cursor: pointer;
  transition: all 0.15s;
}

.remove-match-button:focus-visible {
  background: color-mix(in srgb, var(--danger) 28%, transparent);
}

.remove-match-button:active {
  transform: scale(0.95);
}

.match-manual {
  font-size: 0.75rem;
  color: var(--text-muted);
  font-style: italic;
}

.student-search-select {
  padding: 0.5rem;
  border: 1.5px solid var(--input-border);
  border-radius: 6px;
  font-size: 0.9rem;
  min-width: 200px;
}

/* Student Search Container */
.student-search-container {
  position: relative;
  width: 100%;
}

.student-search-input {
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1.5px solid var(--input-border);
  border-radius: 6px;
  font-size: 0.9rem;
  outline: none;
}

.student-search-input:focus {
  border-color: var(--accent);
}

.student-search-results {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  max-height: 220px;
  overflow-y: auto;
  background: var(--surface);
  color: var(--text-light);
  border: 1.5px solid var(--border-color);
  border-radius: 14px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
  z-index: 50;
}

.student-search-result-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6rem 0.85rem;
  cursor: pointer;
  background: var(--surface);
  border-bottom: 1px solid
    color-mix(in srgb, var(--border-color) 35%, transparent);
}

.student-search-result-item:last-child {
  border-bottom: none;
}

.student-search-result-item:active,
.student-search-result-item:focus-visible {
  background: var(--surface-muted);
}

.student-search-result-item .student-name {
  font-weight: 600;
  color: var(--text-light);
}

.student-search-result-item .student-class {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Upload Results */
.upload-results {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.upload-results h3 {
  margin: 0;
  font-size: 1.2rem;
  color: var(--text-light);
}

.results-summary {
  padding: 1rem;
  background: var(--surface-muted);
  color: var(--text-light);
  border-radius: 8px;
  font-weight: 600;
}

.results-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-height: 300px;
  overflow-y: auto;
}

.result-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem 1rem;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-light);
  font-size: 0.9rem;
}

.result-item.success {
  background: color-mix(in srgb, #2ea043 18%, var(--surface));
  color: color-mix(in srgb, #2ea043 65%, var(--text-light));
}

.result-item.failed {
  background: color-mix(in srgb, var(--danger) 18%, var(--surface));
  color: var(--danger);
}

.error-text {
  font-size: 0.85rem;
}

.student-import-textarea {
  width: 100%;
  min-height: 180px;
  max-height: 55dvh;
  resize: vertical;
  overflow: auto;
  white-space: pre;
  font-family: monospace;
  padding: 0.75rem;
  background: var(--surface);
  color: var(--text-light);
  border: 1px solid var(--border-color);
  border-radius: 8px;
}
.student-import-field {
  display: grid;
  grid-template-rows: minmax(2.5em, auto) auto;
  gap: 0.3rem;
  min-width: 0;
}
.student-import-field select {
  width: 100%;
  min-width: 0;
}
</style>
