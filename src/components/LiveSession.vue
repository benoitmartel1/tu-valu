<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from "vue";
import {
  Users,
  Cake,
  Flame,
  EyeOff,
  Sun,
  Moon,
  X,
  Plus,
  Trash2,
  BarChart3,
  Eye,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Undo2,
  Download,
  Upload,
  Check,
  HatGlasses,
  Funnel,
  User,
  LogOut,
  createLucideIcon,
  PenIcon,
  Component,
} from "@lucide/vue";
import { preferences } from "../stores/preferences";
import { listProtectedStudents } from "../stores/protectedStudents";
import { allRows } from "../lib/data";
import {
  birthdayInDays,
  studentName,
  belongsTo,
  observationClass,
  isSkillComplete,
  isStudentComplete,
  gradeSnapshot,
} from "../lib/domain";
import {
  computeClassNumbersByClass,
  normalizeEventScore,
  compareStudents,
  computeStudentAreaBudget,
} from "../lib/studentOrder";
import {
  BONUS_STAR_MARKER,
  isBonusStarEvent,
} from "../lib/reportGrades";
import {
  buildTeamInventory,
  isBatchExpired,
  deleteTeamBatchFromDb,
} from "../lib/teamInventory";
import StudentAvatar from "./StudentAvatar.vue";
import SpecialRosterPopup from "./popup/SpecialRosterPopup.vue";
import Birthdays from "./popup/Birthdays.vue";
import LoadingPopup from "./popup/LoadingPopup.vue";
import { supabase } from "../supabase";
import { skillIconNames } from "../data/skillIcons";
import { signOut, userEmail, userId } from "../stores/auth";

const BASE = import.meta.env.BASE_URL; // "/tu-valu/"

const Sneaker = createLucideIcon("Sneaker", [
  ["path", { d: "M14.1 7.9 12.5 10" }],
  ["path", { d: "M17.4 10.1 16 12" }],
  [
    "path",
    {
      d: "M2 16a2 2 0 0 0 2 2h13c2.8 0 5-2.2 5-5a2 2 0 0 0-2-2c-.8 0-1.6-.2-2.2-.7l-6.2-4.2c-.4-.3-.9-.2-1.3.1 0 0-.6.8-1.2 1.1a3.5 3.5 0 0 1-4.2.1C4.4 7 3.7 6.3 3.7 6.3A.92.92 0 0 0 2 7Z",
    },
  ],
  ["path", { d: "M2 11c0 1.7 1.3 3 3 3h7" }],
]);
import ClassDetail from "./detail/ClassDetail.vue";
import EvalDetail from "./detail/EvalDetail.vue";
import StudentDetail from "./detail/StudentDetail.vue";
import SkillDetail from "./detail/SkillDetail.vue";
import RangeInput from "./RangeInput.vue";
import BonusStarZone from "./BonusStarZone.vue";
import IconSelector from "./popup/IconSelector.vue";
import Settings from "./popup/Settings.vue";
import ClassModal from "./modal/ClassModal.vue";
import EvalModal from "./modal/EvalModal.vue";
import ReportModal from "./modal/ReportModal.vue";
import TeamModal from "./modal/TeamModal.vue";
import ActionConfirmation from "./popup/ActionConfirmation.vue";

const actionConfirmation = ref(null);
const showBirthdays = ref(false);
const birthdayToday = ref(new Date());
const birthdayOpenedOn = ref("");
const birthdayDay = computed(() => birthdayToday.value.toLocaleDateString("en-CA"));
const hasBirthdaysToday = computed(() =>
  allStudents.value.some((student) => birthdayInDays(student.birth_date, birthdayToday.value) === 0),
);
const birthdayUnseen = computed(() =>
  hasBirthdaysToday.value && birthdayOpenedOn.value !== birthdayDay.value,
);
let birthdayTimer;
onMounted(() => {
  birthdayToday.value = new Date();
  birthdayTimer = setInterval(() => { birthdayToday.value = new Date(); }, 60000);
});
onUnmounted(() => clearInterval(birthdayTimer));
function openBirthdays() {
  birthdayToday.value = new Date();
  birthdayOpenedOn.value = birthdayDay.value;
  showBirthdays.value = true;
}
const hiddenStudents = ref(new Set());
const absentStudents = ref(new Set());
const priorities = ref({});
const saveError = ref("");
const savingEvent = ref(false);
const activeTeamIds = ref([]);
const teamBatchId = ref(null);
const allTeams = ref([]);
const allTeamRelationships = ref([]);
const teamInventory = computed(
  () =>
    buildTeamInventory(
      allTeams.value,
      allTeamRelationships.value,
      allStudents.value,
      classes.value,
    ).batches,
);
const teamBatches = computed(() => teamInventory.value.map((b) => b.id));
let restoredSessionForUser = null;

function sessionStorageKey() {
  return userId.value ? `tu-valu-session:${userId.value}` : null;
}

function restorePersistedSession() {
  const key = sessionStorageKey();
  if (!key || restoredSessionForUser === userId.value) return;
  restoredSessionForUser = userId.value;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const snap = JSON.parse(raw);
    if (!snap || typeof snap !== "object") return;

    const validClassIds = new Set(classes.value.map((c) => c.id));
    const validStudentIds = new Set(allStudents.value.map((s) => s.id));
    const validEvalIds = new Set(
      evaluations.value.filter((e) => !e.archived_at).map((e) => e.id),
    );
    const validSkillIds = new Set(skills.value.map((sk) => sk.id));

    if (Array.isArray(snap.checkedClassIds)) {
      checkedClassIds.value = new Set(
        snap.checkedClassIds.filter((id) => validClassIds.has(id)),
      );
    }
    if (Array.isArray(snap.checkedStudentIds)) {
      checkedStudentIds.value = new Set(
        snap.checkedStudentIds.filter((id) => validStudentIds.has(id)),
      );
    }
    if (Array.isArray(snap.excludedStudentIds)) {
      excludedStudentIds.value = new Set(
        snap.excludedStudentIds.filter((id) => validStudentIds.has(id)),
      );
    }
    if (Array.isArray(snap.checkedEvalIds)) {
      checkedEvalIds.value = new Set(
        snap.checkedEvalIds.filter((id) => validEvalIds.has(id)),
      );
    }
    if (Array.isArray(snap.checkedSkillIds)) {
      checkedSkillIds.value = new Set(
        snap.checkedSkillIds.filter((id) => validSkillIds.has(id)),
      );
    }
    if (
      snap.teamBatchId &&
      teamInventory.value.some((b) => b.id === snap.teamBatchId)
    ) {
      teamBatchId.value = snap.teamBatchId;
      syncActiveBatchTeams();
    }
    if (typeof snap.teamsActive === "boolean") {
      teamsActive.value = snap.teamsActive && teams.value.length > 0;
    }
    if (Array.isArray(snap.activeTeamIds)) {
      activeTeamIds.value = snap.activeTeamIds.filter((id) =>
        teams.value.some((t) => t.id === id),
      );
    }
  } catch {
    /* Ignore malformed storage */
  }
}
function deselectAll() {
  checkedClassIds.value = new Set();
  checkedStudentIds.value = new Set();
  excludedStudentIds.value = new Set();
  hiddenStudents.value = new Set();
  absentStudents.value = new Set();
}
const rosterStudents = computed(() =>
  allStudents.value.filter(
    (s) =>
      (checkedStudentIds.value.has(s.id) ||
        [...checkedClassIds.value].some((id) => belongsTo(s, id))) &&
      !excludedStudentIds.value.has(s.id),
  ),
);
const cohortStudents = computed(() =>
  rosterStudents.value.filter((s) => !absentStudents.value.has(s.id)),
);
const visibleStudents = computed(() =>
  sortedStudents.value.filter(
    (s) =>
      !hiddenStudents.value.has(s.id) &&
      !absentStudents.value.has(s.id) &&
      !isStudentComplete(s.id, currentSkills.value, counts.value),
  ),
);
const specialRoster = ref(null);
const specialRosterError = ref("");
const specialRosterIcon = computed(() => ({ hidden: EyeOff, priority: Flame, absent: HatGlasses })[specialRoster.value]);
const specialRosterLabel = computed(() => ({ hidden: "Élèves retirés", priority: "Élèves prioritaires", absent: "Élèves absents" })[specialRoster.value]);
const specialRosterStudents = computed(() => allStudents.value.filter((student) =>
  specialRoster.value === "hidden" ? hiddenStudents.value.has(student.id)
    : specialRoster.value === "priority" ? Boolean(priorities.value[student.id])
      : absentStudents.value.has(student.id),
));
function openSpecialRoster(kind) {
  if (drag.value) return;
  specialRosterError.value = "";
  specialRoster.value = kind;
}
async function removeFromSpecialRoster(id) {
  if (savingEvent.value) return;
  if (specialRoster.value === "hidden") {
    const next = new Set(hiddenStudents.value);
    next.delete(id);
    hiddenStudents.value = next;
  } else if (specialRoster.value === "priority") {
    const next = { ...priorities.value };
    delete next[id];
    priorities.value = next;
  } else {
    savingEvent.value = true;
    specialRosterError.value = "";
    try {
      const actions = actionHistory.value.filter((action) => action.absent && action.studentId === id);
      const ids = actions.flatMap((action) => action.eventIds || []);
      if (ids.length) {
        const { error } = await supabase.from("tu_session_events").delete().in("id", ids);
        if (error) throw error;
      }
      actionHistory.value = actionHistory.value.filter((action) => !actions.includes(action));
      const next = new Set(absentStudents.value);
      next.delete(id);
      absentStudents.value = next;
      await startSession();
    } catch (error) {
      specialRosterError.value = error.message;
    } finally {
      savingEvent.value = false;
    }
  }
}
let countRequest = 0;

// ── Setup state ───────────────────────────────────────
const classes = ref([]);
const evaluations = ref([]);
const selectedClassId = ref(null);
const dataLoading = ref(false);
const hasLoadedData = ref(false);
const countLoading = ref(false);
const loading = computed(() => dataLoading.value || countLoading.value);
let dataRequest = 0;

// ── Picker state ──────────────────────────────────────
const classModalTab = ref("select"); // 'select' | 'edit'
const evalModalTab = ref("select"); // 'select' | 'edit'

// Single variable to track which modal is open: 'class', 'eval', 'report', 'teams', or null
const activeModal = ref(null);

// Helper functions to check if a specific modal is open
const isClassModalOpen = computed(() => activeModal.value === "class");
const isEvalModalOpen = computed(() => activeModal.value === "eval");
const isReportModalOpen = computed(() => activeModal.value === "report");
const isTeamModalOpen = computed(() => activeModal.value === "teams");

// Unified function to toggle modals
function toggleModal(modalName) {
  activeModal.value = activeModal.value === modalName ? null : modalName;
}

// ── Teams state ───────────────────────────────────────
const teams = ref([]); // All teams from database
const activeTeamId = ref(null); // Currently selected team for filtering (null = all teams)
const teamsActive = ref(false); // Whether team concept is currently active in session
const studentTeamMap = ref({}); // { studentId: teamId }

// Team colors palette
const teamColors = [
  "#FF0000", // Red
  "#0066CC", // Blue
  "#00AA00", // Green
  "#FFD700", // Yellow/Gold
  "#FF8C00", // Orange
  "#000000", // Black
  "#FF69B4", // Pink
  "#9932CC", // Purple
  "#FFFFFF", // White

  "#00CED1", // Cyan/Turquoise
];

function getTeamColor(teamId) {
  if (!teamId) return null;
  const team = teams.value.find((t) => t.id === teamId);
  if (!team) return null;
  // Use team's saved color, or fallback to palette based on index
  if (team.color) return team.color;
  const teamIndex = teams.value.findIndex((t) => t.id === teamId);
  return teamColors[teamIndex % teamColors.length];
}

function getStudentTeamColor(studentId) {
  const teamId = studentTeamMap.value[studentId];
  return getTeamColor(teamId);
}

function getStudentTeamPillStyle(studentId) {
  if (!teamsActive.value) {
    return {
      border: "none",
      "--pill-base-color": "var(--class-accent)",
    };
  }
  const color = getStudentTeamColor(studentId);
  if (!color) {
    return {
      border: "3px dashed var(--border-color)",
      "--pill-base-color": "#334155",
    };
  }
  const upper = color.toUpperCase();
  const isLightColor = upper === "#FFFFFF" || upper === "#FFD700";
  const isDarkColor = upper === "#000000";
  const mixPct = isLightColor ? "38%" : "54%";
  return {
    border: `4px solid ${color}`,
    "--pill-base-color": `color-mix(in srgb, ${color} ${mixPct}, #141c24)`,
    boxShadow: isDarkColor
      ? "inset 0 0 0 1.5px rgba(255, 255, 255, 0.38)"
      : isLightColor
        ? "0 0 0 1px rgba(0, 0, 0, 0.28)"
        : "none",
  };
}

// ── Checkbox selection state ───────────────────────────
const checkedClassIds = ref(new Set());
const checkedEvalIds = ref(new Set());
const checkedStudentIds = ref(new Set());
const checkedSkillIds = ref(new Set());
const excludedStudentIds = ref(new Set()); // students excluded from a checked class
const excludedSkillIds = ref(new Set()); // skills excluded from a checked evaluation

// Computed properties for counts (ensures reactivity)
const checkedSkillCount = computed(() => checkedSkillIds.value.size);
const checkedClassCount = computed(() => checkedClassIds.value.size);
const checkedEvalCount = computed(() => checkedEvalIds.value.size);
const checkedStudentCount = computed(() => checkedStudentIds.value.size);

function toggleChecked(id, type) {
  let set;
  if (type === "class") set = checkedClassIds.value;
  else if (type === "eval") set = checkedEvalIds.value;
  else if (type === "student") set = checkedStudentIds.value;
  else if (type === "skill") set = checkedSkillIds.value;
  if (set.has(id)) {
    set.delete(id);
  } else {
    set.add(id);
  }
  // Trigger reactivity by reassigning
  if (type === "class") checkedClassIds.value = new Set(set);
  else if (type === "eval") checkedEvalIds.value = new Set(set);
  else if (type === "student") checkedStudentIds.value = new Set(set);
  else if (type === "skill") checkedSkillIds.value = new Set(set);
}

// ── Expand/collapse folder state ───────────────────────
const expandedClassId = ref(null);
const expandedEvalId = ref(null);

async function toggleClassExpand(cls) {
  if (expandedClassId.value === cls.id) {
    expandedClassId.value = null;
    return;
  }
  expandedClassId.value = cls.id;
}

async function toggleEvalExpand(ev) {
  if (expandedEvalId.value === ev.id) {
    expandedEvalId.value = null;
    return;
  }
  expandedEvalId.value = ev.id;
}

// ── Class CRUD state ───────────────────────────────────

// ── Evaluation CRUD state ──────────────────────────────

// ── Live state ────────────────────────────────────────
const allStudents = ref([]); // Single source of truth for all students
const students = ref([]); // Students currently in active session (for drag-drop)
const skills = ref([]);
const sessionEvents = ref([]); // Loaded non-'abs' events for active students & skills
const counts = ref({}); // { studentId: { skillId: count } } — all events
const usedLevels = ref({}); // { studentId: { skillId: { level: true } } }
const levelCounts = ref({}); // { studentId: { skillId: { level: count } } }

const classNumbersByClass = computed(() =>
  computeClassNumbersByClass(allStudents.value, classes.value),
);

const classNameMap = computed(() =>
  Object.fromEntries(classes.value.map((c) => [c.id, c.name])),
);

const totalSelectedPoolCount = computed(() => {
  const relevantClassIds = new Set(checkedClassIds.value);
  for (const sid of checkedStudentIds.value) {
    const st = allStudents.value.find((s) => s.id === sid);
    for (const cid of st?.class_ids || [st?.class_id]) {
      if (cid) relevantClassIds.add(cid);
    }
  }
  if (relevantClassIds.size === 0) return 0;
  return allStudents.value.filter((s) =>
    [...relevantClassIds].some((cid) => belongsTo(s, cid)),
  ).length;
});

const presentSelectedCount = computed(
  () =>
    cohortStudents.value.filter((s) => !hiddenStudents.value.has(s.id)).length,
);

// ── Reactive computed arrays ─────────────────────────
// Current students to display (based on selections and team filter)
const currentStudents = computed(() => {
  const excluded = excludedStudentIds.value;

  // Filter allStudents based on checked classes/students, exclusions, gender, and team
  return allStudents.value.filter((s) => {
    // Check if student is in a checked class
    const isInCheckedClass = [...checkedClassIds.value].some((id) =>
      belongsTo(s, id),
    );
    // Check if student is individually checked
    const isIndividuallyChecked = checkedStudentIds.value.has(s.id);
    // Check if student is excluded
    const isExcluded = excluded.has(s.id);

    // Apply gender filter
    let matchesGender = true;
    if (genderFilter.value === "male") {
      matchesGender = s.gender === "M";
    } else if (genderFilter.value === "female") {
      matchesGender = s.gender === "F";
    }

    // Apply team filter if teams are active
    let matchesTeam = true;
    if (teamsActive.value && activeTeamIds.value.length) {
      matchesTeam = activeTeamIds.value.includes(studentTeamMap.value[s.id]);
    }

    return (
      (isInCheckedClass || isIndividuallyChecked) &&
      !isExcluded &&
      matchesGender &&
      matchesTeam
    );
  });
});

watch(
  () => [preferences.showPhoto, currentStudents.value],
  ([enabled, selected]) => {
    if (!enabled || !allStudents.value.length) return;
    const withPhoto = selected.filter((student) => Boolean(student.photo_url?.trim())).length;
    console.info("[Selected student photos]", {
      selected: selected.length,
      withPhoto,
      withoutPhoto: selected.length - withPhoto,
    });
    if (selected.length && !withPhoto) {
      console.warn("[Selected student photos] None of the selected students has a saved photo. Initials are expected; photo requests are skipped.");
    }
  },
  { flush: "post" },
);
// Current evaluations/skills to display
const currentSkills = computed(() => {
  // Simply return all skills that are in checkedSkillIds
  return skills.value.filter(
    (sk) =>
      checkedSkillIds.value.has(sk.id) &&
      !evaluations.value.find((ev) => ev.id === sk.evaluation_id)?.archived_at,
  );
});

// ── Logout handler ────────────────────────────────────
async function handleLogout() {
  if (confirm("Are you sure you want to sign out?")) {
    await signOut();
  }
}

// ── Load all data on mount ────────────────────────────
async function loadAllData() {
  const request = ++dataRequest;
  dataLoading.value = true;
  saveError.value = "";
  try {
    const [
      classData,
      evalData,
      studentData,
      memberships,
      skillData,
      protectedStudents,
    ] = await Promise.all([
      allRows(() =>
        supabase.from("tu_classes").select("*").order("name").order("id"),
      ),
      allRows(() =>
        supabase
          .from("tu_evaluations")
          .select("*")
          .order("sort_order")
          .order("id"),
      ),
      allRows(() => supabase.from("tu_students").select("*").order("id")),
      allRows(() =>
        supabase
          .from("tu_student_classes")
          .select("*")
          .order("student_id")
          .order("class_id"),
      ),
      allRows(() =>
        supabase.from("tu_skills").select("*").order("name").order("id"),
      ),
      listProtectedStudents().catch(() => null),
    ]);
    if (request !== dataRequest) return;
    const surnameOrderById = new Map(
      (protectedStudents || []).map((p) => [p.id, p.surname_order]),
    );
    classes.value = classData;
    evaluations.value = evalData;
    skills.value = skillData;
    allStudents.value = studentData.map((s) => ({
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
    await loadTeams();
    restorePersistedSession();
    if (hasEvalSelection.value) await startSession();
    hasLoadedData.value = true;
  } catch (error) {
    if (request === dataRequest) saveError.value = error.message;
  } finally {
    if (request === dataRequest) dataLoading.value = false;
  }
}

// ── Teams functions ───────────────────────────────────
function syncActiveBatchTeams() {
  if (
    !teamBatchId.value ||
    !teamInventory.value.some((b) => b.id === teamBatchId.value)
  ) {
    // Prefer the most recent batch matching currently checked classes if any
    const checked = checkedClassIds.value;
    const matching =
      checked.size > 0
        ? teamInventory.value.find((b) =>
            b.classIds.some((cid) => checked.has(cid)),
          )
        : null;
    teamBatchId.value =
      matching?.id || teamInventory.value[0]?.id || null;
  }
  const activeBatch = teamInventory.value.find(
    (b) => b.id === teamBatchId.value,
  );
  teams.value = activeBatch ? activeBatch.teams : [];
  studentTeamMap.value = activeBatch ? { ...activeBatch.studentTeamMap } : {};
  activeTeamIds.value = activeTeamIds.value.filter((id) =>
    teams.value.some((t) => t.id === id),
  );
  if (teams.value.length === 0 && teamsActive.value) {
    teamsActive.value = false;
  }
}

async function loadTeams() {
  const [rawTeams, relationships] = await Promise.all([
    allRows(() =>
      supabase
        .from("tu_teams")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id"),
    ),
    allRows(() =>
      supabase
        .from("tu_student_teams")
        .select("*")
        .order("student_id")
        .order("team_id"),
    ),
  ]);

  const { normalizedTeams, batches } = buildTeamInventory(
    rawTeams,
    relationships,
    allStudents.value,
    classes.value,
  );

  // Automatically purge expired ephemeral batches (> 24h and not pinned)
  const expiredBatches = batches.filter((b) => isBatchExpired(b));
  if (expiredBatches.length > 0) {
    const expiredTeamIds = new Set(
      expiredBatches.flatMap((b) => b.teams.map((t) => t.id)),
    );
    allTeams.value = normalizedTeams.filter((t) => !expiredTeamIds.has(t.id));
    allTeamRelationships.value = relationships.filter(
      (r) => !expiredTeamIds.has(r.team_id),
    );
    Promise.all(
      expiredBatches.map((b) => deleteTeamBatchFromDb(supabase, b)),
    ).catch((err) => console.warn("Failed to purge expired ephemeral teams:", err));
  } else {
    allTeams.value = normalizedTeams;
    allTeamRelationships.value = relationships;
  }

  syncActiveBatchTeams();
}

watch(teamBatchId, (value, previous) => {
  if (value !== previous) {
    syncActiveBatchTeams();
  }
});

// Persist active session & team state across page refreshes
watch(
  () => [
    hasLoadedData.value,
    userId.value,
    [...checkedClassIds.value].join(","),
    [...checkedStudentIds.value].join(","),
    [...excludedStudentIds.value].join(","),
    [...checkedEvalIds.value].join(","),
    [...checkedSkillIds.value].join(","),
    teamsActive.value,
    teamBatchId.value,
    activeTeamIds.value.join(","),
  ],
  () => {
    if (!hasLoadedData.value) return;
    const key = sessionStorageKey();
    if (!key) return;
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          checkedClassIds: [...checkedClassIds.value],
          checkedStudentIds: [...checkedStudentIds.value],
          excludedStudentIds: [...excludedStudentIds.value],
          checkedEvalIds: [...checkedEvalIds.value],
          checkedSkillIds: [...checkedSkillIds.value],
          teamsActive: teamsActive.value,
          teamBatchId: teamBatchId.value,
          activeTeamIds: activeTeamIds.value,
        }),
      );
    } catch {
      /* Storage full or unavailable */
    }
  },
);

function openTeamModal() {
  toggleModal("teams");
}

async function onTeamsCreated(selectedBatchId) {
  await loadTeams();
  if (selectedBatchId) {
    teamBatchId.value = selectedBatchId;
    syncActiveBatchTeams();
  }
  teamsActive.value = teams.value.length > 0;
  activeModal.value = null;
}

async function onTeamInventoryChanged(nextBatchId = null) {
  await loadTeams();
  if (nextBatchId && teamInventory.value.some((b) => b.id === nextBatchId)) {
    teamBatchId.value = nextBatchId;
    teamsActive.value = true;
  }
  syncActiveBatchTeams();
}

function toggleTeamFilter(teamId) {
  if (activeTeamId.value === teamId) {
    activeTeamId.value = null; // Show all
  } else {
    activeTeamId.value = teamId; // Filter to this team
  }
}

function toggleTeamsActive() {
  teamsActive.value = !teamsActive.value;
  if (!teamsActive.value) {
    activeTeamId.value = null;
  }
}

// ── Drag-and-drop state ───────────────────────────────
const drag = ref(null); // { student, startX, startY, currentX, currentY, offsetX, offsetY, width, height }
const hoveredSkillId = ref(null);
const dropFlash = ref(null); // skillId that just received a drop
const hoveredCriterion = ref(null);
const hoveredLevel = ref(null); // level label being hovered within a zone
const hoveredBonusStar = ref(false);
const hoveredSpecial = ref(null);
const hoveredAbsent = ref(false); // whether drag is over the absent zone

// ── Students row filter state ─────────────────────────
const filterPanelOpen = ref(false);
const userMenuOpen = ref(false);
const VALID_SORTS = ["classNumber", "firstname", "lastname", "ability", "genderMF", "genderFM", "team"];
const rawSavedSort = localStorage.getItem("tu_sort_by");
const normalizedSavedSort = rawSavedSort === "skill" ? "ability" : rawSavedSort;
const sortBy = ref(
  VALID_SORTS.includes(normalizedSavedSort)
    ? normalizedSavedSort
    : "classNumber",
);
const traceScope = ref(
  localStorage.getItem("tu_trace_scope") === "today" ? "today" : "all",
); // 'all' | 'today'
const genderFilter = ref("all"); // 'all' | 'male' | 'female'
const showFilterModal = ref(false); // Modal for filters

watch(sortBy, (val) => {
  try {
    localStorage.setItem("tu_sort_by", val);
  } catch {}
});

watch(traceScope, (val) => {
  try {
    localStorage.setItem("tu_trace_scope", val);
  } catch {}
});

watch(teamsActive, (active) => {
  if (!active && sortBy.value === "team") {
    sortBy.value = "classNumber";
  }
});

onMounted(async () => {
  await loadAllData();
});

async function selectClass(id) {
  selectedClassId.value = selectedClassId.value === id ? null : id;
  // Don't close modal - let user manage classes/students
  if (hasEvalSelection.value) startSession();
}

function openClassModal() {
  toggleModal("class");
  classModalTab.value = "select";
}

async function onStudentImportImported() {
  await loadAllData();
}

// Selected evaluation for modal
const selectedEvalId = ref(null);

function selectEvalInModal(evalId) {
  selectedEvalId.value = selectedEvalId.value === evalId ? null : evalId;
}

// Helper functions for template
function formatStudentName(student) {
  return studentName(student, preferences);
}

function getInitials(firstname, lastname) {
  return (firstname?.[0] || "") + (lastname?.[0] || "");
}

async function startSession() {
  if (!hasStudentSelection.value) {
    ++countRequest;
    countLoading.value = false;
    sessionEvents.value = [];
    counts.value = {};
    usedLevels.value = {};
    levelCounts.value = {};
    return;
  }
  countLoading.value = true;

  // Use currentStudents computed array (already filtered and sorted)
  const request = ++countRequest;
  const stu = [...rosterStudents.value];

  students.value = stu;
  // Don't modify skills.value - it's the master array from the database
  // Template uses currentSkills computed property for filtering

  // Load events for selected students and skills
  const studentIds = stu.map((s) => s.id);
  const skillIds = currentSkills.value.map((s) => s.id);

  if (studentIds.length > 0 && skillIds.length > 0) {
    let eventsRes = [];
    try {
      for (let i = 0; i < studentIds.length; i += 100)
        eventsRes.push(
          ...(await allRows(() =>
            supabase
              .from("tu_session_events")
              .select("*")
              .in("student_id", studentIds.slice(i, i + 100))
              .in("skill_id", skillIds)
              .order("id"),
          )),
        );
    } catch (error) {
      if (request === countRequest) {
        saveError.value = error.message;
        countLoading.value = false;
      }
      return;
    }
    if (request !== countRequest) return;

    const c = {};
    const ul = {};
    const lc = {};

    for (const s of stu) {
      c[s.id] = {};
      ul[s.id] = {};
      lc[s.id] = {};
    }

    for (const ev of eventsRes || []) {
      if (ev.level === "abs") continue;
      if (!c[ev.student_id]) c[ev.student_id] = {};
      if (!ul[ev.student_id]) ul[ev.student_id] = {};
      if (!lc[ev.student_id]) lc[ev.student_id] = {};
      if (!ul[ev.student_id][ev.skill_id]) ul[ev.student_id][ev.skill_id] = {};
      if (!lc[ev.student_id][ev.skill_id]) lc[ev.student_id][ev.skill_id] = {};
      c[ev.student_id][ev.skill_id] = (c[ev.student_id][ev.skill_id] || 0) + 1;
      if (ev.level) {
        ul[ev.student_id][ev.skill_id][ev.level] = true;
        lc[ev.student_id][ev.skill_id][ev.level] =
          (lc[ev.student_id][ev.skill_id][ev.level] || 0) + 1;
      }
    }

    sessionEvents.value = (eventsRes || []).filter((ev) => ev.level !== "abs");
    counts.value = c;
    usedLevels.value = ul;
    levelCounts.value = lc;
  } else {
    sessionEvents.value = [];
    counts.value = {};
    usedLevels.value = {};
    levelCounts.value = {};
  }

  countLoading.value = false;
}

// ── Trace scope & evaluation score maps ───────────────
function isTodayEvent(iso) {
  if (!iso) return true;
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

const scopedStudentCounts = computed(() => {
  const map = {};
  const onlyToday = traceScope.value === "today";
  const activeSkillSet = new Set(currentSkills.value.map((s) => s.id));
  for (const ev of sessionEvents.value) {
    if (!activeSkillSet.has(ev.skill_id)) continue;
    if (onlyToday && !isTodayEvent(ev.created_at)) continue;
    map[ev.student_id] = (map[ev.student_id] || 0) + 1;
  }
  return map;
});

const maxScopedCount = computed(() => {
  let max = 0;
  for (const s of cohortStudents.value) {
    max = Math.max(max, scopedStudentCounts.value[s.id] || 0);
  }
  return max;
});

const scopedBonusStarCounts = computed(() => {
  const map = {};
  const onlyToday = traceScope.value === "today";
  const activeSkillSet = new Set(currentSkills.value.map((s) => s.id));
  for (const ev of sessionEvents.value) {
    if (!activeSkillSet.has(ev.skill_id)) continue;
    if (onlyToday && !isTodayEvent(ev.created_at)) continue;
    if (!isBonusStarEvent(ev)) continue;
    map[ev.student_id] = (map[ev.student_id] || 0) + 1;
  }
  return map;
});

const maxEffectiveScopedCount = computed(() => {
  let max = 0;
  for (const s of cohortStudents.value) {
    const eff =
      (scopedStudentCounts.value[s.id] || 0) +
      (scopedBonusStarCounts.value[s.id] || 0) * 0.75;
    max = Math.max(max, eff);
  }
  return max;
});

const studentEvalScoreMap = computed(() => {
  const skillById = new Map(currentSkills.value.map((sk) => [sk.id, sk]));
  const sums = {};
  const cnts = {};
  for (const ev of sessionEvents.value) {
    const sk = skillById.get(ev.skill_id);
    if (!sk) continue;
    const norm = normalizeEventScore(ev, sk);
    if (norm == null) continue;
    sums[ev.student_id] = (sums[ev.student_id] || 0) + norm;
    cnts[ev.student_id] = (cnts[ev.student_id] || 0) + 1;
  }
  const scores = {};
  for (const id of Object.keys(cnts)) {
    scores[id] = sums[id] / cnts[id];
  }
  return scores;
});

const sortContext = computed(() => ({
  sortBy: sortBy.value,
  classNumbersByClass: classNumbersByClass.value,
  checkedClassIds: checkedClassIds.value,
  evalScoreMap: studentEvalScoreMap.value,
  teamsActive: teamsActive.value,
  studentTeamMap: studentTeamMap.value,
  teams: teams.value,
  classNameMap: classNameMap.value,
}));

// ── Sorted students ───────────────────────────────────
const sortedStudents = computed(() => {
  const ctx = sortContext.value;
  return [...currentStudents.value].sort((a, b) => compareStudents(a, b, ctx));
});

const isGenderSplit = computed(() => {
  if (sortBy.value !== "genderMF" && sortBy.value !== "genderFM") return false;
  const hasMale = visibleStudents.value.some((s) => s.gender === "M");
  const hasFemale = visibleStudents.value.some((s) => s.gender === "F");
  return hasMale && hasFemale;
});

const visibleStudentGroups = computed(() => {
  if (!isGenderSplit.value) {
    return [{ key: "all", students: visibleStudents.value }];
  }
  const males = visibleStudents.value.filter((s) => s.gender === "M");
  const females = visibleStudents.value.filter((s) => s.gender === "F");
  const others = visibleStudents.value.filter(
    (s) => s.gender !== "M" && s.gender !== "F",
  );
  return sortBy.value === "genderMF"
    ? [
        { key: "M", students: males },
        { key: "F", students: [...females, ...others] },
      ]
    : [
        { key: "F", students: females },
        { key: "M", students: [...males, ...others] },
      ];
});

// ── Responsive student pill density (keeps >= 50% height for skills) ──
const appRootElement = ref(null);
const topBarElement = ref(null);
const studentsRowElement = ref(null);
const studentsCenterElement = ref(null);
const pillDensityScale = ref(1);
const studentRowMaxHeight = ref(null);
let fittingDensity = false;
let densityRefitPending = false;
let densityResizeObserver = null;

function measureStudentsContentHeight() {
  const el = studentsCenterElement.value;
  if (!el) return 0;
  if (isGenderSplit.value) {
    const panes = el.querySelectorAll(".students-gender-pane");
    if (panes.length) {
      let maxH = 0;
      for (const pane of panes) {
        maxH = Math.max(maxH, pane.scrollHeight);
      }
      return maxH;
    }
  }
  return el.scrollHeight;
}

async function fitStudentPillsToBudget() {
  if (fittingDensity) {
    densityRefitPending = true;
    return;
  }
  fittingDensity = true;
  try {
    do {
      densityRefitPending = false;
      const root = appRootElement.value;
      const center = studentsCenterElement.value;
      if (
        !root ||
        !center ||
        currentSkills.value.length === 0 ||
        visibleStudents.value.length === 0 ||
        activeModal.value
      ) {
        pillDensityScale.value = 1;
        studentRowMaxHeight.value = null;
        continue;
      }
      const availableHeight =
        root.clientHeight - (topBarElement.value?.offsetHeight || 56) - 12;
      const budget = computeStudentAreaBudget(
        availableHeight,
        currentSkills.value.length,
      );
      if (!budget) {
        pillDensityScale.value = 1;
        studentRowMaxHeight.value = null;
        continue;
      }
      studentRowMaxHeight.value = budget;
      let padY = 24;
      if (studentsRowElement.value && typeof getComputedStyle === "function") {
        const cs = getComputedStyle(studentsRowElement.value);
        padY =
          (parseFloat(cs.paddingTop) || 0) +
          (parseFloat(cs.paddingBottom) || 0);
      }
      const innerBudget = Math.max(64, budget - padY);
      await nextTick();

      for (let i = 0; i < 4; i++) {
        const contentHeight = measureStudentsContentHeight();
        if (contentHeight <= innerBudget + 2) {
          if (i === 0 && contentHeight < innerBudget * 0.84 && pillDensityScale.value < 1) {
            const grown = Math.min(
              1,
              Number(
                (
                  pillDensityScale.value *
                  Math.sqrt((innerBudget * 0.92) / Math.max(1, contentHeight))
                ).toFixed(3),
              ),
            );
            if (grown <= pillDensityScale.value + 0.01) break;
            const prev = pillDensityScale.value;
            pillDensityScale.value = grown;
            await nextTick();
            if (measureStudentsContentHeight() > innerBudget + 2) {
              pillDensityScale.value = prev;
              await nextTick();
              break;
            }
            continue;
          }
          break;
        }
        if (pillDensityScale.value <= 0.45) break;
        const shrunk = Math.max(
          0.45,
          Number(
            (
              pillDensityScale.value *
              Math.sqrt(innerBudget / contentHeight) *
              0.96
            ).toFixed(3),
          ),
        );
        if (shrunk >= pillDensityScale.value - 0.005) break;
        pillDensityScale.value = shrunk;
        await nextTick();
      }
    } while (densityRefitPending);
  } finally {
    fittingDensity = false;
  }
}

watch(
  [
    () => visibleStudents.value.length,
    () => currentSkills.value.length,
    () => preferences.showPhoto,
    () => preferences.individual,
    () => preferences.showFirstname,
    () => preferences.showLastname,
    () => preferences.showCustomName,
    isGenderSplit,
    () => activeModal.value,
  ],
  () => {
    fitStudentPillsToBudget();
  },
  { flush: "post" },
);

watch(
  appRootElement,
  (el) => {
    densityResizeObserver?.disconnect();
    if (!el || typeof ResizeObserver === "undefined") return;
    densityResizeObserver = new ResizeObserver(() => {
      fitStudentPillsToBudget();
    });
    densityResizeObserver.observe(el);
    fitStudentPillsToBudget();
  },
  { flush: "post" },
);

onUnmounted(() => {
  densityResizeObserver?.disconnect();
});

// ── Session evaluation stats ──────────────────────────
const maxSessionCount = computed(() => {
  // Read counts.value explicitly to ensure dependency tracking
  void counts.value;
  let max = 0;
  for (const s of currentStudents.value) {
    max = Math.max(max, studentTotalCount(s.id));
  }
  return max;
});

// ── Evaluation helpers ────────────────────────────────
function studentTotalCount(studentId) {
  return Object.values(counts.value[studentId] || {}).reduce(
    (a, b) => a + b,
    0,
  );
}

function hasPriorEvals(studentId, skillId) {
  if (!studentId) return false;
  return (counts.value[studentId]?.[skillId] || 0) > 0;
}

function getSkillScale(skill) {
  if (skill.scale && Array.isArray(skill.scale) && skill.scale.length > 0) {
    return skill.scale;
  }
  return ["1", "2", "3", "4", "5"];
}

// Categories have no ordered maximum. Letter scales run from low to high.
function isMaximumLevel(skill, level) {
  if (skill.grading_mode === "category") return false;
  const scale = getSkillScale(skill);
  if (skill.grading_mode === "letter")
    return String(level) === String(scale[scale.length - 1]);
  const values = scale.map(Number);
  return values.every(Number.isFinite) && Number(level) === Math.max(...values);
}
// Calculate grid columns for zone segments - cap at ~12 per row for wrapping
function getZoneGridColumns(skill) {
  const scaleLength = getSkillScale(skill).length;
  // Cap at 12 columns per row, will wrap to multiple rows if needed
  const colsPerRow = Math.min(scaleLength, 12);
  return `repeat(${colsPerRow}, 1fr)`;
}

function hasUsedLevel(studentId, skillId, level) {
  return !!usedLevels.value[studentId]?.[skillId]?.[level];
}

// ── Darkening & Pill Scale helpers ────────────────────
const studentVisualMap = computed(() => {
  const map = {};
  const countsMap = scopedStudentCounts.value;
  const bonusMap = scopedBonusStarCounts.value;
  const max = maxScopedCount.value;
  const maxEff = maxEffectiveScopedCount.value;
  const evalScores = studentEvalScoreMap.value;

  const hasAnyModulationData = cohortStudents.value.some(
    (s) =>
      (countsMap[s.id] || 0) > 0 ||
      evalScores[s.id] != null ||
      s.ability_level != null,
  );

  const MIN_SCALE = 0.7;
  const MAX_SCALE = 1.25;

  for (const s of cohortStudents.value) {
    const count = countsMap[s.id] || 0;
    const bonusCount = bonusMap[s.id] || 0;
    const effectiveCount = count + bonusCount * 0.75;

    // 1. Pronounced darkening right from the 1st trace (bonus stars darken further)
    let colorKeep = 100;
    let wrapperOpacity = 1;
    if (effectiveCount > 0) {
      const step = 1 - Math.pow(0.55, effectiveCount); // 1→0.45, 2→0.70, 3→0.83, 4→0.91
      const rel = maxEff > 0 ? effectiveCount / maxEff : 0;
      const d = Math.min(1, 0.75 * step + 0.25 * rel);
      colorKeep = Math.max(16, Math.round((1 - d * 0.8) * 100));
      wrapperOpacity = Number(Math.max(0.32, 1 - d * 0.64).toFixed(3));
    }

    // 2. Pill scale (~125% max for weak/unassessed → ~70% min for strong & frequently assessed)
    let scale = 1;
    if (hasAnyModulationData) {
      const manualAbility =
        s.ability_level != null ? (Number(s.ability_level) - 1) / 4 : null;
      const evalAbility = evalScores[s.id] ?? null;
      const ability =
        manualAbility != null && evalAbility != null
          ? 0.5 * manualAbility + 0.5 * evalAbility
          : (manualAbility ?? evalAbility ?? 0.2);

      let lessGaze;
      if (max === 0) {
        // Before any traces are dropped, modulate solely from manual ability_level if present
        lessGaze = manualAbility != null ? manualAbility : 0.45;
      } else {
        const freq =
          count === 0
            ? 0
            : 0.45 * (count / Math.max(1, max)) +
              0.55 * Math.min(1, count / 4);
        const starBoost = bonusCount > 0 ? Math.min(0.25, bonusCount * 0.18) : 0;
        lessGaze = Math.max(0, Math.min(1, 0.55 * ability + 0.45 * freq + starBoost));
      }

      scale = Number(
        (MAX_SCALE - lessGaze * (MAX_SCALE - MIN_SCALE)).toFixed(3),
      );
    }

    map[s.id] = { colorKeep, wrapperOpacity, scale };
  }
  return map;
});

function studentWrapperOpacity(studentId) {
  return studentVisualMap.value[studentId]?.wrapperOpacity ?? 1;
}

function studentColorKeep(studentId) {
  return `${studentVisualMap.value[studentId]?.colorKeep ?? 100}%`;
}

function studentPillScale(studentId) {
  return studentVisualMap.value[studentId]?.scale ?? 1;
}

// ── Drag-and-drop ─────────────────────────────────────
function onDragMove(e) {
  if (!drag.value) return;
  e.preventDefault();

  drag.value.currentX = e.clientX;
  drag.value.currentY = e.clientY;

  // hit-test drop zones and level sub-segments
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const zone = el?.closest("[data-skill-id]");

  hoveredSkillId.value = zone ? zone.dataset.skillId : null;
  hoveredCriterion.value = el?.closest("[data-criterion]")?.dataset.criterion || null;
  const seg = el?.closest("[data-level]");
  hoveredBonusStar.value = !!el?.closest("[data-bonus-star]");
  hoveredLevel.value = seg ? seg.dataset.level : null;
  console.log(
    hoveredLevel.value
      ? `Hovering level: ${hoveredLevel.value}`
      : "Not hovering over a level segment",
  );
  hoveredAbsent.value = !!el?.closest("[data-absent-zone]");
  hoveredSpecial.value = el?.closest("[data-hide-zone]") ? "hidden"
    : el?.closest("[data-priority-zone]") ? "priority"
      : hoveredAbsent.value ? "absent" : null;
}

function onDragCancel() {
  document.body.style.touchAction = "";
  document.body.style.userSelect = "";
  document.removeEventListener("pointermove", onDragMove);
  document.removeEventListener("pointerup", onDragEnd);
  document.removeEventListener("pointercancel", onDragCancel);
  drag.value = null;
  hoveredSkillId.value = null;
  hoveredLevel.value = null;
  hoveredCriterion.value = null;
  hoveredBonusStar.value = false;
  hoveredAbsent.value = false;
  hoveredSpecial.value = null;
}

async function markStudentAbsent(student) {
  const classId = observationClass(
    student,
    checkedClassIds.value,
    selectedClassId.value,
  );
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  const { data: existing, error } = await supabase
    .from("tu_session_events")
    .select("skill_id")
    .eq("student_id", student.id)
    .eq("level", "abs")
    .gte("created_at", day.toISOString());
  if (error) throw error;
  const ids = new Set((existing || []).map((e) => e.skill_id));
  const events = currentSkills.value
    .filter((sk) => !ids.has(sk.id))
    .map((sk) => ({
      class_id: classId,
      evaluation_id: sk.evaluation_id,
      student_id: student.id,
      skill_id: sk.id,
      level: "abs",
      user_id: userId.value,
    }));
  if (!currentSkills.value.length)
    throw new Error("Sélectionnez une habileté pour consigner une absence.");
  let eventIds = [];
  if (events.length) {
    const { data, error: insertError } = await supabase
      .from("tu_session_events")
      .insert(events)
      .select("id");
    if (insertError) throw insertError;
    eventIds = data.map((e) => e.id);
  }
  actionHistory.value.push({ absent: true, studentId: student.id, eventIds });
  absentStudents.value = new Set([...absentStudents.value, student.id]);
}
async function onDragEnd() {
  const active = drag.value;
  const target = active
    ? document.elementFromPoint(active.currentX, active.currentY)
    : null;
  const skillId = hoveredSkillId.value,
    level = hoveredLevel.value;
  const criterion =
    hoveredCriterion.value ||
    target?.closest("[data-criterion]")?.getAttribute("data-criterion") ||
    null;
  const isBonusStar =
    hoveredBonusStar.value || !!target?.closest("[data-bonus-star]");
  onDragCancel();
  if (!active || savingEvent.value) return;
  const student = active.student;
  if (target?.closest("[data-priority-zone]")) {
    priorities.value = {
      ...priorities.value,
      [student.id]: Math.min(3, (priorities.value[student.id] || 0) + 1),
    };
    return;
  }
  if (target?.closest("[data-hide-zone]")) {
    hiddenStudents.value = new Set([...hiddenStudents.value, student.id]);
    return;
  }
  savingEvent.value = true;
  saveError.value = "";
  try {
    if (target?.closest("[data-absent-zone]")) {
      await markStudentAbsent(student);
      return;
    }
    const skill = currentSkills.value.find((sk) => sk.id === skillId);
    if (!skill || level == null) return;
    if (isSkillComplete(student.id, skill, counts.value))
      throw new Error(
        "Le nombre maximal de traces est atteint pour cette habileté.",
      );
    const isCategory = skill.grading_mode === "category";
    // The DB trigger checks that `level` is in `tu_skills.scale`.
    // For category skills, `scale` holds category names, so store the sign in `criterion`.
    const eventLevel = isCategory ? String(criterion || level) : String(level);
    const eventCriterion = isCategory ? String(level) : criterion;
    const comment = isBonusStar && !isCategory ? BONUS_STAR_MARKER : null;

    const { data, error } = await supabase
      .from("tu_session_events")
      .insert({
        class_id: observationClass(
          student,
          checkedClassIds.value,
          selectedClassId.value,
        ),
        evaluation_id: skill.evaluation_id,
        student_id: student.id,
        skill_id: skill.id,
        level: eventLevel,
        user_id: userId.value,
        grading_snapshot: gradeSnapshot(skill),
        comment,
        criterion: eventCriterion,
        team_id: teamsActive.value
          ? studentTeamMap.value[student.id] || null
          : null,
      })
      .select("id")
      .single();
    if (error) throw error;
    const displayLevel = isCategory
      ? `${eventLevel} ${eventCriterion === "+1" ? "+" : "−"}`
      : comment === BONUS_STAR_MARKER
        ? `${eventLevel} ${BONUS_STAR_MARKER}`
        : eventLevel;
    const confirmationDetails = {
      studentName: formatStudentName(student),
      skillName: skill.name,
      level: displayLevel,
    };
    actionHistory.value.push({
      studentId: student.id,
      eventId: data.id,
      confirmationDetails,
    });
    actionConfirmation.value?.show(confirmationDetails);
    dropFlash.value = skill.id;
    setTimeout(() => {
      dropFlash.value = null;
    }, 400);
    await startSession();
  } catch (error) {
    saveError.value = error.message || "Impossible d’enregistrer la trace.";
  } finally {
    savingEvent.value = false;
  }
}

function onDragStart(e, student) {
  if (drag.value || savingEvent.value || loading.value) return; // one confirmed action at a time
  e.preventDefault();

  const rect = e.currentTarget.getBoundingClientRect();
  const sourcePill = e.currentTarget.querySelector(".student-bubble") || e.currentTarget;
  const sourceStyle = getComputedStyle(sourcePill);
  const textStyle = getComputedStyle(sourcePill.querySelector(".student-label") || sourcePill);
  drag.value = {
    backgroundColor: sourceStyle.backgroundColor,
    color: textStyle.color,
    student,
    startX: e.clientX,
    startY: e.clientY,
    currentX: e.clientX,
    currentY: e.clientY,
    offsetX: e.clientX - rect.left,
    offsetY: e.clientY - rect.top,
    width: rect.width,
    height: rect.height,
  };

  document.body.style.touchAction = "none";
  document.body.style.userSelect = "none";
  document.addEventListener("pointermove", onDragMove);
  document.addEventListener("pointerup", onDragEnd);
  document.addEventListener("pointercancel", onDragCancel);
}

// ── Undo last action ────────────────────────────────────
async function undoLastAction() {
  if (savingEvent.value) return;
  const action = actionHistory.value.at(-1);
  if (!action) return;
  savingEvent.value = true;
  try {
    const ids = action.eventIds || [action.eventId];
    if (ids.length) {
      const { error } = await supabase
        .from("tu_session_events")
        .delete()
        .in("id", ids);
      if (error) throw error;
    }
    actionHistory.value.pop();
    if (action.absent) {
      const ids = new Set(absentStudents.value);
      ids.delete(action.studentId);
      absentStudents.value = ids;
    }
    if (action.confirmationDetails)
      actionConfirmation.value?.show(action.confirmationDetails, true);
    await startSession();
  } catch (error) {
    saveError.value = error.message;
  } finally {
    savingEvent.value = false;
  }
}

// ── Clone style (computed for reactivity) ─────────────
const cloneStyle = computed(() => {
  if (!drag.value) return { display: "none" };
  return {
    position: "fixed",
    left: drag.value.currentX - drag.value.offsetX + "px",
    top: drag.value.currentY - drag.value.offsetY + "px",
    width: drag.value.width + "px",
    height: drag.value.height + "px",
    backgroundColor: drag.value.backgroundColor,
    color: drag.value.color,
    opacity: 1,
    zIndex: 200,
    pointerEvents: "none",
  };
});

// ── Eval ID → title lookup ────────────────────────────
const evalNameById = computed(() => {
  const map = {};
  for (const ev of evaluations.value) {
    map[ev.id] = ev.title;
  }
  return map;
});

// ── Session metadata ──────────────────────────────────
const selectedEvaluation = computed(() => {
  // Return the first checked eval for display purposes
  const firstId = [...checkedEvalIds.value][0];
  return firstId ? evaluations.value.find((e) => e.id === firstId) : null;
});
const selectedClass = computed(() =>
  classes.value.find((c) => c.id === selectedClassId.value),
);

const hasStudentSelection = computed(
  () => checkedClassIds.value.size > 0 || checkedStudentIds.value.size > 0,
);

const hasEvalSelection = computed(
  () => checkedEvalIds.value.size > 0 || checkedSkillIds.value.size > 0,
);

// Helper to get skills for an evaluation
function getSkillsForEval(evalId) {
  return skills.value.filter((s) => s.evaluation_id === evalId);
}

// Helper to check if an eval has any of its skills selected
function evalHasSelectedSkills(evalId) {
  const evSkills = getSkillsForEval(evalId);
  return evSkills.some((sk) => checkedSkillIds.value.has(sk.id));
}

const evalSelectionSummary = computed(() => {
  const evalCount = checkedEvalIds.value.size;
  const skillCount = checkedSkillIds.value.size;
  if (evalCount === 0 && skillCount === 0) return "";
  const parts = [];
  if (evalCount > 0) {
    const names = [...checkedEvalIds.value]
      .map((id) => evaluations.value.find((e) => e.id === id))
      .filter(Boolean)
      .map((e) => e.title);
    if (names.length <= 2) {
      parts.push(names.join(" · "));
    } else {
      parts.push(`${names[0]} +${evalCount - 1}`);
    }
  }
  if (skillCount > 0 && evalCount === 0) {
    parts.push(`${skillCount} habileté${skillCount > 1 ? "s" : ""}`);
  }
  return parts.join(" · ");
});

const selectionSummary = computed(() => {
  const total = totalSelectedPoolCount.value;
  const present = presentSelectedCount.value;
  if (total === 0 && present === 0) return "";
  return `${present}/${total}`;
});

async function handleClassCheck(cls) {
  const wasChecked = checkedClassIds.value.has(cls.id);
  toggleChecked(cls.id, "class");

  // Clear any excluded students for this class when checking
  if (!wasChecked) {
    const students = allStudents.value.filter((s) => belongsTo(s, cls.id));
    const newExcluded = new Set(excludedStudentIds.value);
    for (const s of students) {
      newExcluded.delete(s.id);
    }
    excludedStudentIds.value = newExcluded;
  }
  // currentStudents computed will automatically update
}

async function refreshReportAfterStudentChange() {
  if (activeModal.value === "report" && reportModalRef.value) {
    await reportModalRef.value.loadReportData();
  }
}

async function handleStudentCheck(classId, student, isSelected) {
  const isClassSelected = checkedClassIds.value.has(classId);

  if (isClassSelected) {
    // Class is checked — toggle this student's exclusion
    const newExcluded = new Set(excludedStudentIds.value);
    if (isSelected) {
      newExcluded.add(student.id);
    } else {
      newExcluded.delete(student.id);
    }
    excludedStudentIds.value = newExcluded;
  } else {
    // Class is not checked — toggle individual student
    if (isSelected) toggleChecked(student.id, "student");
    else if (!checkedStudentIds.value.has(student.id)) {
      toggleChecked(student.id, "student");
    }
  }

  // Reload live view to reflect exclusion changes
  if (hasEvalSelection.value) await startSession();
  await refreshReportAfterStudentChange();
}

async function handleEvalCheck(ev) {
  const wasChecked = checkedEvalIds.value.has(ev.id);
  const evSkills = getSkillsForEval(ev.id);
  const nextSkills = new Set(checkedSkillIds.value);

  if (wasChecked) {
    toggleChecked(ev.id, "eval");
    for (const sk of evSkills) {
      nextSkills.delete(sk.id);
    }
  } else {
    toggleChecked(ev.id, "eval");
    for (const sk of evSkills) {
      nextSkills.add(sk.id);
    }
  }
  checkedSkillIds.value = nextSkills;
}

function handleSkillCheck(ev, skill) {
  // Simply toggle the skill in checkedSkillIds
  if (checkedSkillIds.value.has(skill.id)) {
    checkedSkillIds.value.delete(skill.id);
  } else {
    checkedSkillIds.value.add(skill.id);
  }

  // Reload live view to reflect skill changes
  if (hasEvalSelection.value && hasStudentSelection.value) startSession();
}

// ── Editing class title (for the ClassDetail modal header) ─
const editingClassTitle = computed(() => {
  if (classDetailId.value === "new") return "Nouvelle classe";
  if (classDetailId.value) {
    const cls = classes.value.find((c) => c.id === classDetailId.value);
    return cls?.name || "Chargement…";
  }
  return "Groupes";
});

// ── Detail view names (for student/skill sub-views) ──────
const studentDetailName = computed(() => {
  if (!studentDetailId.value) return "";
  const found = allStudents.value.find((s) => s.id === studentDetailId.value);
  if (found) return `${found.firstname} ${found.lastname}`;
  return "";
});

// Clear student detail when selected class changes
watch(selectedClassId, () => {
  // Student detail is now managed by ClassModal
});

// ── Undo history ────────────────────────────────────────
const actionHistory = ref([]); // { studentId, skillId, level, eventId }[]

// ── Live preview animation ────────────────────────────
const liveAnimating = ref(false);

watch(
  () => [
    isClassModalOpen.value,
    isEvalModalOpen.value,
    isReportModalOpen.value,
    isTeamModalOpen.value,
  ],
  (
    [curClass, curEval, curReport, curTeams],
    [prevClass, prevEval, prevReport, prevTeams],
  ) => {
    // Re-trigger enter animation when any modal closes
    if (
      (prevClass || prevEval || prevReport || prevTeams) &&
      !(curClass || curEval || curReport || curTeams)
    ) {
      liveAnimating.value = true;
      setTimeout(() => {
        liveAnimating.value = false;
      }, 500);
    }
  },
);

watch(
  () => [
    rosterStudents.value.map((s) => s.id).join(","),
    currentSkills.value.map((s) => s.id).join(","),
  ],
  () => startSession(),
);
const reportModalRef = ref(null); // Reference to ReportModal component

async function openReport() {
  if (activeModal.value === "report") {
    activeModal.value = null;
    return;
  }
  if (!hasStudentSelection.value || !hasEvalSelection.value) return;

  toggleModal("report");

  // Wait for modal to mount, then load data
  await nextTick();
  if (reportModalRef.value) {
    await reportModalRef.value.loadReportData();
  }
}

defineExpose({
  openClassModal,
  selectedClass,
  hasEvalSelection,
});
const liveScreenElement = ref(null);
const specialZonesTop = ref(36);
watch([liveScreenElement, currentSkills], ([screen], _old, onCleanup) => {
  if (!screen) return;
  const alignSpecialZones = () => {
    const boxes = screen.querySelector(".zone-segments, .observation-zone, .rubric-criteria");
    if (boxes) specialZonesTop.value = Math.max(0, boxes.getBoundingClientRect().top - screen.getBoundingClientRect().top);
  };
  const observer = new ResizeObserver(alignSpecialZones);
  observer.observe(screen);
  const header = screen.querySelector(".zone-header");
  if (header) observer.observe(header);
  alignSpecialZones();
  onCleanup(() => observer.disconnect());
}, { flush: "post" });
</script>

<template>
  <div
    ref="appRootElement"
    class="app-root"
    :aria-busy="loading || savingEvent"
    :class="{
      'modal-open':
        isClassModalOpen ||
        isEvalModalOpen ||
        isReportModalOpen ||
        isTeamModalOpen,
    }"
  >
    <div ref="topBarElement" class="top-bar">
      <div class="top-bar-left">
        <button
          class="undo-btn"
          :disabled="actionHistory.length === 0 || savingEvent"
          title="Annuler la dernière action"
          @click="undoLastAction"
        >
          <Undo2 :size="20" />Undo
        </button>
      </div>
      <div class="top-bar-center">
        <!-- {{ hoveredSkillId }}<br />
        {{ hoveredLevel }}<br /> -->

        <button
          class="fab"
          :class="{
            'fab--filled': hasStudentSelection,
            'fab--modal-open': isClassModalOpen,
          }"
          title="Classes"
          @click="openClassModal()"
        >
          <template v-if="hasStudentSelection">
            <Users :size="20" />
            <span class="fab-selected-name">{{ selectionSummary }}</span>
          </template>
          <template v-else>
            <Users :size="20" />
          </template>
        </button>
        <button
          class="fab fab--eval"
          :class="{
            'fab--filled': hasEvalSelection,
            'fab--modal-open': isEvalModalOpen,
          }"
          title="Évaluations"
          @click="toggleModal('eval')"
        >
          <template v-if="hasEvalSelection">
            <Sneaker :size="20" />
            <span class="fab-selected-name">{{ checkedSkillCount }}</span>
          </template>
          <template v-else>
            <Sneaker :size="20" />
          </template>
        </button>
        <!-- Teams button -->
        <button
          class="fab fab--teams"
          :class="{ 'fab--modal-open': isTeamModalOpen }"
          :disabled="currentStudents.length === 0"
          title="Équipes"
          @click="openTeamModal"
        >
          <Component :size="20" />
        </button>
        <!-- Report button -->
        <button
          class="fab"
          :class="{ 'fab--modal-report': isReportModalOpen }"
          :disabled="!hasStudentSelection || !hasEvalSelection"
          title="Rapport"
          @click="openReport"
        >
          <BarChart3 :size="20" />
        </button>
      </div>
      <div class="top-bar-spacer">
        <ActionConfirmation ref="actionConfirmation" />
      </div>
      <div class="top-bar-right">
        <div class="toolbar-utilities" role="group" aria-label="Affichage et anniversaires">
        <button class="utility-btn birthday-btn"
          :class="{ 'birthday-btn--today': hasBirthdaysToday, 'birthday-btn--unseen': birthdayUnseen }"
          :title="hasBirthdaysToday ? 'Anniversaires aujourd’hui' : 'Anniversaires'"
          :aria-label="hasBirthdaysToday ? 'Anniversaires aujourd’hui' : 'Anniversaires'"
          :aria-expanded="showBirthdays"
          @click="openBirthdays">
          <Cake :size="20" />
        </button>
        <button
          class="utility-btn"
          title="Changer le thème"
          @click="
            preferences.theme = preferences.theme === 'dark' ? 'light' : 'dark'
          "
        >
          <Sun v-if="preferences.theme === 'dark'" :size="20" /><Moon
            v-else
            :size="20"
          />
        </button>
        </div>
        <!-- User menu -->
        <div class="user-menu-container">
          <button
            class="user-menu-btn"
            @click="userMenuOpen = !userMenuOpen"
            title="User menu"
          >
            <User :size="24" />
          </button>

          <!-- User menu popup -->
          <div v-if="userMenuOpen" class="user-menu-popup" @click.stop>
            <div v-if="userEmail" class="user-menu-email">
              {{ userEmail }}
            </div>
            <button class="user-menu-logout" @click="handleLogout">
              <LogOut :size="18" />
              <span>Déconnexion</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="saveError" class="feature-error" role="alert">
      {{ saveError }} <button @click="loadAllData">Réessayer</button>
      <button @click="saveError = ''">Fermer</button>
    </div>
    
    <LoadingPopup v-if="dataLoading && !hasLoadedData" />
    <!-- ── MAIN CONTENT (stacked layers) ────────────────── -->
    <div class="main-content" @click="userMenuOpen = false">
      <!-- LIVE SCREEN (always visible) -->
      <div ref="liveScreenElement" class="live-screen" :class="{ 'live-screen--special-zones': currentSkills.length && currentStudents.length }">
        <aside v-if="currentSkills.length && currentStudents.length" class="special-eval-zones" :style="{ paddingTop: specialZonesTop + 'px' }" aria-label="Zones spéciales">
        <button type="button" class="special-drop session-drop" :class="{ 'special-drop--hover': hoveredSpecial === 'hidden' }" @pointerenter="hoveredSpecial = 'hidden'" @pointerleave="hoveredSpecial = null" data-hide-zone
          title="Élèves retirés" aria-label="Élèves retirés" :aria-expanded="specialRoster === 'hidden'"
          @click="openSpecialRoster('hidden')"><EyeOff :size="22" /></button>
        <button type="button" class="special-drop session-drop" :class="{ 'special-drop--hover': hoveredSpecial === 'priority' }" @pointerenter="hoveredSpecial = 'priority'" @pointerleave="hoveredSpecial = null" data-priority-zone
          title="Élèves prioritaires" aria-label="Élèves prioritaires" :aria-expanded="specialRoster === 'priority'"
          @click="openSpecialRoster('priority')"><Flame :size="22" /></button>
        <button type="button" class="special-drop session-drop" :class="{ 'special-drop--hover': hoveredSpecial === 'absent' }" @pointerenter="hoveredSpecial = 'absent'" @pointerleave="hoveredSpecial = null" data-absent-zone
          title="Élèves absents" aria-label="Élèves absents" :aria-expanded="specialRoster === 'absent'"
          @click="openSpecialRoster('absent')"><HatGlasses :size="22" /></button>
        </aside>
        <!-- Drop zones -->
        <div
          v-if="currentSkills.length > 0 && currentStudents.length > 0"
          class="zones-container"
          :class="{
            'zones-container--enter': liveAnimating,
            'zones-container--grid': currentSkills.length > 5,
          }"
        >
          <div
            v-for="skill in currentSkills"
            :key="skill.id"
            class="drop-zone"
            :class="{
              'zone-hover':
                hoveredSkillId === skill.id &&
                !hasPriorEvals(drag?.student?.id, skill.id),
              'zone-hover-prior':
                hoveredSkillId === skill.id &&
                hasPriorEvals(drag?.student?.id, skill.id),
              'zone-flash': dropFlash === skill.id,
            }"
            :data-skill-id="skill.id"
          >
            <div class="zone-header">
              <span class="zone-name">
                <span class="zone-eval-name">{{
                  evalNameById[skill.evaluation_id]
                }}</span>
                <img
                  v-if="skill.icon"
                  :src="`${BASE}icons/skills/${skill.icon}.svg`"
                  class="zone-skill-icon"
                  alt=""
                />
                <span class="zone-skill-name"
                  >{{ skill.name }}
                  <small
                    v-if="
                      drag && isSkillComplete(drag.student.id, skill, counts)
                    "
                    >— Terminé</small
                  ></span
                >
              </span>
            </div>

            <div v-if="skill.grading_mode === 'category'" class="zone-segments observation-zones"
              :style="{ gridTemplateColumns: getZoneGridColumns(skill) }">
              <div v-for="category in getSkillScale(skill)" :key="category" class="observation-zone"
                :class="{ 'observation-zone-hover': drag && hoveredSkillId === String(skill.id) && hoveredCriterion === String(category) }">
                <span class="observation-label">{{ category }}</span>
                <div v-for="sign in ['+1', '-1']" :key="sign" class="observation-half"
                  :class="{ 'observation-positive': sign === '+1', 'observation-negative': sign === '-1',
                    'observation-half-hover': drag && hoveredSkillId === String(skill.id) && hoveredCriterion === String(category) && hoveredLevel === sign }"
                  :data-skill-id="skill.id" :data-level="sign" :data-criterion="category">
                  <span>{{ sign === '+1' ? '+' : '−' }}</span>
                </div>
              </div>
            </div>
            <div v-else-if="skill.grading_mode === 'rubric'" class="rubric-criteria">
              <div
                v-for="criterion in skill.criteria"
                :key="criterion"
                class="rubric-column"
              >
                <strong>{{ criterion }}</strong>
                <div
                  v-for="value in [...getSkillScale(skill)].reverse()"
                  :key="value"
                  class="zone-segment"
                  :data-skill-id="skill.id"
                  :data-level="value"
                  :data-criterion="criterion"
                  :class="{
                    'segment-hover':
                      String(hoveredSkillId) === String(skill.id) &&
                      hoveredLevel === String(value) &&
                      hoveredCriterion === String(criterion) &&
                      !hoveredBonusStar,
                  }"
                >
                  <BonusStarZone
                    v-if="isMaximumLevel(skill, value)"
                    :active="
                      Boolean(
                        drag &&
                        hoveredBonusStar &&
                        String(hoveredSkillId) === String(skill.id) &&
                        String(hoveredLevel) === String(value) &&
                        hoveredCriterion === String(criterion),
                      )
                    "
                  />
                  {{ Number(value) > 0 ? "+" : "" }}{{ value }}
                </div>
              </div>
            </div>
            <div
              v-else
              class="zone-segments"
              :style="{ gridTemplateColumns: getZoneGridColumns(skill) }"
            >
              <div
                v-for="level in getSkillScale(skill)"
                :key="level"
                class="zone-segment"
                :class="{
                  'segment-hover':
                    String(hoveredSkillId) === String(skill.id) &&
                    String(hoveredLevel) === String(level) &&
                    !hoveredBonusStar,
                  'segment-used': hasUsedLevel(
                    drag?.student?.id,
                    skill.id,
                    level,
                  ),
                }"
                :data-skill-id="skill.id"
                :data-level="level"
              >
                <BonusStarZone
                  v-if="isMaximumLevel(skill, level)"
                  :active="
                    Boolean(
                      drag &&
                      hoveredBonusStar &&
                      String(hoveredSkillId) === String(skill.id) &&
                      String(hoveredLevel) === String(level),
                    )
                  "
                />
                {{ level }}
                <span
                  v-if="
                    (levelCounts[drag?.student?.id]?.[skill.id]?.[level] || 0) >
                    0
                  "
                  class="segment-used-dots"
                >
                  <span
                    v-for="n in levelCounts[drag?.student?.id]?.[skill.id]?.[
                      level
                    ] || 0"
                    :key="n"
                    class="segment-used-dot"
                  ></span>
                </span>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="zones-empty">
          <div class="brand">
            <img class="hero-img" src="/tu-hero.png" alt="" />
            <!-- <div class="brand-name">Tuvalu</div> -->
          </div>
        </div>

        <!-- Floating drag clone -->
        <Teleport to="body">
          <div v-if="drag" class="drag-clone" :style="cloneStyle">
            <StudentAvatar
              v-if="preferences.showPhoto"
              :student="drag.student"
            />
            {{ formatStudentName(drag.student) }}
          </div>
        </Teleport>
      </div>

      <!-- MODAL OVERLAY (top layer) -->
      <div
        v-show="
          isClassModalOpen ||
          isEvalModalOpen ||
          isReportModalOpen ||
          isTeamModalOpen
        "
        class="picker-screen picker-screen--modal"
        @click.self="toggleModal('class')"
      >
        <Transition name="panel-drawer" mode="out-in">
          <ClassModal
            v-if="isClassModalOpen"
            key="class"
            :classes="classes"
            :selected-class-id="selectedClassId"
            :all-students="allStudents"
            :checked-class-ids="checkedClassIds"
            :checked-student-ids="checkedStudentIds"
            :excluded-student-ids="excludedStudentIds"
            :class-numbers-by-class="classNumbersByClass"
            :sort-context="sortContext"
            @deselect-all="deselectAll"
            @close="toggleModal('class')"
            @select-class="selectClass"
            @student-check="handleStudentCheck"
            @class-check="handleClassCheck"
            @data-changed="loadAllData"
          />

          <!-- Evaluation modal -->
          <EvalModal
            v-else-if="isEvalModalOpen"
            key="eval"
            :evaluations="evaluations"
            :selected-eval-id="selectedEvalId"
            :skills="skills"
            :checked-eval-ids="checkedEvalIds"
            :checked-skill-ids="checkedSkillIds"
            :base-url="BASE"
            :skill-icon-names="skillIconNames"
            @close="toggleModal('eval')"
            @select-eval="selectEvalInModal"
            @skill-check="(id) => toggleChecked(id, 'skill')"
            @eval-check="handleEvalCheck"
            @data-changed="loadAllData"
          />

          <!-- Report modal Rapport-->
          <ReportModal
            v-else-if="isReportModalOpen"
            ref="reportModalRef"
            key="report"
            :checked-class-ids="checkedClassIds"
            :checked-skill-ids="checkedSkillIds"
            :current-students="rosterStudents"
            :skills="skills"
            :classes="classes"
            :user-id="userId"
            :teams="teams"
            :student-team-map="studentTeamMap"
            :class-numbers-by-class="classNumbersByClass"
            :sort-by="sortBy"
            :teams-active="teamsActive"
            :sort-context="sortContext"
            @update:sort-by="sortBy = $event"
            @close="toggleModal('report')"
          />

          <!-- Teams modal -->
          <TeamModal
            v-else-if="isTeamModalOpen"
            key="teams"
            :current-students="sortedStudents"
            :all-students="allStudents"
            :classes="classes"
            :checked-class-ids="checkedClassIds"
            :active-eval-title="selectedEvaluation?.title || ''"
            :team-inventory="teamInventory"
            :active-batch-id="teamBatchId"
            :teams-active="teamsActive"
            :sort-context="sortContext"
            @close="toggleModal('teams')"
            @teams-created="onTeamsCreated"
            @inventory-changed="onTeamInventoryChanged"
          />
        </Transition>
      </div>
    </div>

    <!-- ── PERMANENT STUDENTS ROW ───────────────────────── -->
    <div
      ref="studentsRowElement"
      class="students-row"
      :style="{
        '--pill-density-scale': pillDensityScale,
        maxHeight: studentRowMaxHeight ? `${studentRowMaxHeight}px` : undefined,
      }"
    >
      <!-- Left zone: filter toggle -->
      <div class="students-row-left">
        <button
          class="fab students-row-btn"
          :class="{ 'fab--filled': showFilterModal }"
          title="Filtrer"
          @click="showFilterModal = true"
        >
          <Funnel :size="16" />
        </button>

      </div>

      <!-- Middle zone: student bubbles -->
      <div
        ref="studentsCenterElement"
        class="students-row-center"
        :class="{ 'students-row-center--gender-split': isGenderSplit }"
      >
        <template v-if="currentStudents.length > 0">
          <div
            v-for="group in visibleStudentGroups"
            :key="group.key"
            :class="isGenderSplit ? 'students-gender-pane' : 'students-flat-pane'"
          >
            <div
              v-for="student in group.students"
              :key="student.id"
              class="student-wrapper"
              :class="{ 'is-ghost': drag?.student?.id === student.id }"
              :data-student-id="student.id"
              :style="{
                opacity: studentWrapperOpacity(student.id),
                '--student-color-keep': studentColorKeep(student.id),
                '--pill-scale': studentPillScale(student.id),
                '--student-ink': '#ffffff',
                outline: priorities[student.id]
                  ? `${priorities[student.id] + 1}px solid var(--priority-color)`
                  : 'none',
              }"
              @pointerdown="onDragStart($event, student)"
            >
              <div
                class="student-bubble"
                :class="{ 'student-bubble--photo': preferences.showPhoto }"
                :style="getStudentTeamPillStyle(student.id)"
              >
                <StudentAvatar v-if="preferences.showPhoto" :student="student" />
                <span v-if="formatStudentName(student)" class="student-label">{{
                  formatStudentName(student)
                }}</span>
                <span v-else-if="!preferences.showPhoto">{{
                  getInitials(student.firstname, student.lastname)
                }}</span>
                <button
                  v-if="priorities[student.id]"
                  class="priority-reduce"
                  title="Réduire la priorité"
                  @pointerdown.stop
                  @click.stop="
                    priorities = {
                      ...priorities,
                      [student.id]: Math.max(0, priorities[student.id] - 1),
                    }
                  "
                >
                  <Flame :size="16" />{{ priorities[student.id] }}
                </button>
              </div>
            </div>
          </div>
        </template>
        <template v-else-if="currentStudents.length > 0">
          <div
            v-for="student in currentStudents"
            :key="student.id"
            class="student-wrapper"
          >
            <div
              class="student-bubble-preview"
              :class="{ 'student-bubble--photo': preferences.showPhoto }"
              :style="getStudentTeamPillStyle(student.id)"
            >
              <StudentAvatar v-if="preferences.showPhoto" :student="student" />
              <span v-if="formatStudentName(student)" class="student-label">{{
                formatStudentName(student)
              }}</span>
              <span v-else-if="!preferences.showPhoto">{{
                getInitials(student.firstname, student.lastname)
              }}</span>
              <button
                v-if="priorities[student.id]"
                class="priority-reduce"
                title="Réduire la priorité"
                @pointerdown.stop
                @click.stop="
                  priorities = {
                    ...priorities,
                    [student.id]: Math.max(0, priorities[student.id] - 1),
                  }
                "
              >
                <Flame :size="16" />{{ priorities[student.id] }}
              </button>
            </div>
          </div>
        </template>
      </div>

    </div>
  </div>

  <SpecialRosterPopup v-if="specialRoster" :students="specialRosterStudents" :icon="specialRosterIcon"
    :label="specialRosterLabel" :busy="savingEvent" :error="specialRosterError"
    @close="specialRoster = null" @remove="removeFromSpecialRoster" />
  <Birthdays
    v-if="showBirthdays"
    :students="allStudents"
    :initial-all="hasBirthdaysToday"
    :selected-students="rosterStudents"
    @close="showBirthdays = false"
  />
  <!-- Settings/Filter Modal -->
  <Settings
    :show="showFilterModal"
    :sort-by="sortBy"
    :trace-scope="traceScope"
    :gender-filter="genderFilter"
    :teams-active="teamsActive"
    :active-team-id="activeTeamId"
    :teams="teams"
    :active-team-ids="activeTeamIds"
    :team-batches="teamBatches"
    :team-inventory="teamInventory"
    :team-batch-id="teamBatchId"
    @update:active-team-ids="activeTeamIds = $event"
    @update:team-batch-id="teamBatchId = $event"
    @reset-priorities="priorities = {}"
    @close="showFilterModal = false"
    @update:sort-by="sortBy = $event"
    @update:trace-scope="traceScope = $event"
    @update:gender-filter="genderFilter = $event"
    @update:teams-active="teamsActive = $event"
    @update:active-team-id="activeTeamId = $event"
  />
</template>

<style scoped>
@import url("https://fonts.googleapis.com/css2?family=Coiny&display=swap");
@import url("https://fonts.googleapis.com/css2?family=Varela+Round&display=swap");

/* ── Global input styles ─────────────────────────── */
input,
textarea {
  font-size: 1.5rem;
}

/* ── App root ─────────────────────────────────────── */
.app-root {
  --drop-highlight: #e67e22;
  display: flex;
  flex-direction: column;
  height: 100dvh;
  overflow: hidden;
  max-width: 1366px;
  margin: auto;
}

/* ── Top bar & bottom bar ──────────────────────────── */
.top-bar,
.students-row {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  /* padding: 6px 20px 0 20px; */

  /* height: 80px; */
}
.top-bar {
  margin: 6px 20px 0px 20px;
  position: relative;
  display: flex;
  align-items: center;
  /* height: 60px; */
}

.top-bar-right {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}

.user-info {
  display: flex;
  align-items: center;
}

/* User menu */
.user-menu-container {
  position: relative;
}

.user-menu-btn {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: var(--text-light);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s;
}

.user-menu-btn:focus-visible {
  background: rgba(255, 255, 255, 0.2);
}

.user-menu-popup {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  background: rgba(20, 10, 2, 0.95);
  border: 1.5px solid rgba(255, 200, 80, 0.3);
  border-radius: 12px;
  padding: 0.75rem;
  min-width: 250px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.user-menu-email {
  font-size: 0.85rem;
  color: var(--text-light);
  padding: 0.5rem 0.75rem;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 8px;
  word-break: break-all;
  opacity: 0.8;
}

.user-menu-logout {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 8px;
  color: #ef4444;
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  font-family: inherit;
}

.user-menu-logout:focus-visible {
  background: rgba(239, 68, 68, 0.2);
}

.logout-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 8px;
  color: #ef4444;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
}

.students-row {
  padding: 15px;
  gap: 10px;
  /* min-height: 200px; */
  height: auto;
  align-items: flex-start;
}

.app-root.modal-open .students-row {
  display: none;
}

.app-root.modal-open .main-content {
  margin-bottom: 0;
}

.students-row-left,
.students-row-right {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.students-row-center {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: calc(6px * var(--pill-density-scale, 1));
  justify-content: center;
  min-width: 0;
}

.students-flat-pane {
  display: contents;
}

.students-row-center--gender-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 0;
  align-items: start;
}

.students-gender-pane {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-content: flex-start;
  justify-content: center;
  gap: calc(6px * var(--pill-density-scale, 1));
  min-width: 0;
  padding: 0 10px;
}

.students-gender-pane:first-child {
  padding-left: 0;
  border-right: 1px solid color-mix(in srgb, var(--border-color) 45%, transparent);
}

.students-gender-pane:last-child {
  padding-right: 0;
}

.students-row-left {
  position: relative;
  flex-direction: column;
  align-items: center;
  width: 56px;
}
.students-row-left .students-row-btn { width: 48px; }
.students-row-left > button:not(.students-row-btn) {
  max-width: 56px;
  padding: 0.25rem;
  font-size: 0.7rem;
}


.top-bar-center {
  display: flex;
  align-items: flex-end;
  gap: 6px;
}

/* ── Menu buttons ──────────────────────────────────── */
.fab {
  min-width: 100px;
  width: auto;
  border: 2px solid transparent;
  border-radius: 18px;
  padding: 0.8rem 0.75rem;
  margin-bottom: 3px;
  color: var(--text-light);
  background: rgba(0, 0, 0, 0.3);
  font-family: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: all 0.2s;
}
.students-row-left .students-row-btn {
  min-width: 48px;
  width: 48px;
}

.fab svg {
  flex-shrink: 0;
}

.fab-selected-name {
  flex-shrink: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fab:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

/* Filled mode: stroke around the button (for classes and eval only) */
.fab--filled {
  border-color: var(--student-bg);
  background: transparent;
  color: var(--text-light);
  font-weight: 700;
}

/* Modal open: expands down, fills background, removes bottom radius */
.fab--modal-open {
  border-radius: 18px 18px 0 0;
  border-bottom: none;
  margin-bottom: 0;

  padding-bottom: calc(3px + 0.8rem);
  background: var(--student-bg);
  border-color: var(--student-bg);
  color: var(--text-light);
}

/* Report button modal state */
.fab--modal-report {
  background: var(--text-light);
  border-color: var(--text-light);
  color: var(--court-blue);
}

/* ── Eval button (yellow) ─────────────────────────── */
.fab--eval.fab--filled {
  border-color: var(--stadium-yellow);
  background: transparent;
}

.fab--eval.fab--modal-open {
  background: var(--stadium-yellow);
  border-color: var(--stadium-yellow);
  color: var(--text-light);
  font-weight: 700;
}

/* ── Teams button (gray) ─────────────────────── */
.fab--teams.fab--modal-open {
  background: var(--team-gray);
  border-color: var(--team-gray);
  color: var(--text-light);
  font-weight: 700;
}

/* ── Students row action button ───────────────────── */
.students-row-btn {
  flex-shrink: 0;
  padding: 0.5rem;
}

/* ── Filter panel ─────────────────────────────────── */
.filter-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px 24px;
  background: var(--student-bg);
  border-radius: 20px;
  position: absolute;
  left: 0;
  bottom: calc(100% + 12px);
  z-index: 50;
  min-width: 320px;
}

.filter-panel-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.filter-panel-label {
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--text-light);
  opacity: 0.7;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.filter-panel-options {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.filter-option {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-light);
  opacity: 0.7;
  cursor: pointer;
  padding: 8px 18px;
  border-radius: 999px;
  border: 2px solid rgba(255, 255, 255, 0.2);
  transition: all 0.15s;
}

.filter-option input {
  display: none;
}

.filter-option.active {
  opacity: 1;
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.5);
}

.filter-option--disabled {
  opacity: 0.3 !important;
  cursor: not-allowed;
}

.filter-panel-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.toggle-teams-btn {
  padding: 4px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: transparent;
  color: var(--text-light);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}

.toggle-teams-btn.active {
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.5);
}

/* ── Absent drop zone ─────────────────────────────── */
.absent-zone {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 16px;
  border: 2px dashed var(--text-light);
  /* color: rgba(255, 100, 80, 0.5); */
  /* background: rgba(255, 80, 60, 0.08); */
  cursor: default;
  opacity: 0.3;
  transition: all 0.2s;
  pointer-events: auto;
}

.absent-zone--hover {
  /* border-color: rgba(255, 80, 60, 0.8);
  color: rgba(255, 80, 60, 0.95);
  background: rgba(255, 80, 60, 0.2); */
  transform: scale(1.2);
  opacity: 1;
  transform-origin: top right;
}

/* ── Turf background ──────────────────────────────── */
.wood-bg {
  background: #3a5e69;
  /* box-shadow: inset 0 0 60px 20px rgb(116, 199, 255, 0.4); */
  /* filter: brightness(1.45); */

  z-index: 0 !important;
}
/* ── Eval background (yellow) ────────────────────── */
.eval-bg {
  /* --text-light: #1a0e04; */
  background: var(--stadium-yellow);
}

/* ── Teams modal background (gray) ───────────────── */
.team-modal-bg {
  background: var(--team-gray);
}

/* ── Main content (stacked layers) ──────────────── */
.main-content {
  flex: 1;
  position: relative;
  overflow: hidden;
  margin: 0 16px;
  border-radius: 24px;
  min-height: 0;
}

/* ── Picker (no modal — brand screen) ──────────── */
.picker-screen:not(.picker-screen--modal) {
  /* background: radial-gradient(#fc7765, #f57b35); */
  /* border: 2px solid var(--text-light); */
  border-radius: 24px;
}

/* ── Picker ───────────────────────────────────────── */
.picker-screen,
.live-screen {
  position: absolute;
  z-index: 2;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2rem;
  /* padding: 1rem; */
}

.brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  position: relative;
}
.hero-img {
  width: 260px;
  opacity: 1;
  margin-bottom: -12px;
  position: relative;
  z-index: 1;
}
.brand-name {
  font-size: 2.6rem;
  font-weight: 700;
  color: var(--text-light);
  white-space: nowrap;
  margin-top: 15px;
}

.picker-hint {
  color: var(--text-light);
  font-size: 0.85rem;
  font-style: italic;
  opacity: 0.65;
}

/* ── Class preview (students on picker screen) ────── */
.class-preview {
  width: 100%;
  max-width: 500px;
  margin-top: 1.5rem;
  padding: 1rem 1.25rem;
  background: rgba(20, 10, 2, 0.45);
  border: 1px solid rgba(255, 200, 80, 0.12);
  border-radius: 16px;
  backdrop-filter: blur(4px);
}

.class-preview-label {
  font-size: 0.85rem;
  color: var(--text-light);
  opacity: 0.6;
  margin-bottom: 0.75rem;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.class-preview-label strong {
  color: var(--text-light);
  font-weight: 700;
  opacity: 0.85;
}

.class-preview-count {
  margin-left: auto;
  font-size: 0.75rem;
  color: var(--text-light);
  opacity: 0.5;
}

.class-preview-students {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* ── Top bar left section (undo) ──────────────── */
.top-bar-left {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: flex-start;
}

/* ── Top bar spacer pushes session btn right ──── */
.top-bar-spacer {
  flex: 1;
  min-width: 0;
}

.top-bar-right {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding-right: 1rem;
}

.toolbar-utilities {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding-right: 0.65rem;
  margin-right: 0.15rem;
  border-right: 1px solid var(--border-color);
}
.utility-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 50%;
  background: var(--surface-muted);
  color: var(--text-light);
}
.utility-btn:hover {
  background: var(--team-gray);
}

.utility-btn.birthday-btn { --birthday-accent: #e879ad; background: transparent; }
.utility-btn.birthday-btn--today { background: color-mix(in srgb, var(--birthday-accent) 30%, var(--surface)); color: var(--text-light); }
.utility-btn.birthday-btn--unseen { animation: birthday-pulse 0.9s ease-in-out infinite; }
@keyframes birthday-pulse {
  0%, 100% { background-color: transparent; }
  50% { background-color: color-mix(in srgb, var(--birthday-accent) 30%, var(--surface)); }
}
@media (prefers-reduced-motion: reduce) {
  .utility-btn.birthday-btn--unseen { animation: none; }
}

/* ── Undo button ────────────────────────────────── */
.undo-btn {
  border: none;
  /* border: 2px var(--text-light) solid; */
  /* border-radius: 999px; */
  padding: 0.5rem 1rem;
  color: var(--text-light);
  background: none;
  font-family: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    background 0.2s,
    color 0.2s,
    transform 0.15s;
  svg {
    margin-right: 0.2rem;
  }
}
.undo-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

/* ── Student bubble preview (picker screen) ───────── */

/* ── Live layout ──────────────────────────────────── */
.live-screen {
  /* z-index: 3 !important; */
  background: var(--track-red);
  overflow: hidden;
  /* flex: 1; */
  /* display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center; */
  /* gap: 2rem;
  min-height: 0; */
  /* margin: 0 16px; */

  /* width: 100%; */
  /* border-radius: 24px; */
}

/* ── Live preview enter animation ─────────────────── */
@keyframes live-enter {
  0% {
    transform: scale(0.95);
    opacity: 0.6;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}

.zones-container--enter {
  animation: live-enter 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

/* ── Drop zones container ─────────────────────────── */
.zones-container {
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0.5rem 0.1rem;
}

.zones-container--grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  align-items: stretch;
}
.zones-container--grid .drop-zone {
  margin: 0;
  flex: none;
  min-height: 0;
  height: auto;
}

.drop-zone {
  flex: 1;
  display: flex;
  flex-direction: column;
  position: relative;
  margin: 4px 12px;
  /* border: 2px solid rgba(255, 200, 80, 0.2); */
  border-radius: 16px;
  background: rgba(20, 10, 2, 0.35);
  /* overflow: hidden; */
  transition:
    background 0.18s,
    border-color 0.18s,
    transform 0.15s;
  cursor: default;
}

.zone-header {
  text-align: center;
  padding: 8px;
  flex-shrink: 0;
  pointer-events: none;
}

.zone-name {
  display: flex;
  /* flex-direction: column; */
  /* gap: 12px; */
  padding-left: 8px;
  align-items: center;
  line-height: 1.3;
  pointer-events: none;
}

.zone-skill-name,
.zone-eval-name {
  font-size: 1.1rem;
  font-weight: 700;
  color: var(--text-light);
  transition: color 0.18s;
}
.zone-eval-name::after {
  content: "/";
  margin: 0 12px;
  /* opacity: 0.5; */
}
.zone-prior-count {
  position: absolute;
  right: 16px;
  top: 50%;
  transform: translateY(-50%);
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: rgba(232, 168, 32, 0.7);
  color: var(--text-light);
  font-size: 0.75rem;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

/* Zone: hover (no prior evals) */
.zone-hover {
  border-color: rgba(255, 200, 80, 0.7);
  background: rgba(40, 22, 4, 0.6);

  /* transform: scale(1.02); */
}
.zone-hover .zone-name {
  color: var(--text-light);
  /* opacity: 0.85; */
}

.zone-hover-prior .zone-name {
  color: var(--text-light);
  /* opacity: 0.7; */
}

/* Zone: confirmation flash */
@keyframes zone-flash-anim {
  0% {
    background: rgba(232, 168, 32, 0.55);
    border-color: #e8a820;
  }
  100% {
    background: rgba(20, 10, 2, 0.35);
    border-color: rgba(255, 200, 80, 0.2);
  }
}
.zone-flash {
  animation: zone-flash-anim 0.4s ease-out forwards;
}

.zones-empty {
  flex: 1;
  display: flex;
  align-items: flex-end;
  width: 100%;
  justify-content: flex-end;
  color: var(--text-light);
  /* opacity: 0.4; */
}

/* ── Students row ─────────────────────────────────── */
.students-row-container {
  flex-shrink: 0;
  background: rgba(10, 5, 0, 0.6);
  border-top: 1px solid rgba(255, 200, 80, 0.12);
  padding: 6px 8px;
}

/* ── Student wrapper ──────────────────────────────── */
.student-wrapper {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  transition: opacity 0.2s;
  touch-action: none;
  /* background: rgba(255, 142, 50, 0.35); */
}
.student-wrapper:active {
  cursor: grabbing;
}
.student-wrapper.is-ghost {
  opacity: 0.25 !important;
}

/* ── Drag clone ───────────────────────────────────── */
.drag-clone {
  border: 2px solid transparent;
  border-radius: 999px;
  background: rgb(69, 123, 157);
  color: var(--text-light);
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-weight: 700;
  font-size: 1.1rem;
  font-family: inherit;
  padding: 8px 18px;
  transform: scale(1.15);
  white-space: nowrap;
}

/* ── Zone sub-segments (shown during drag) ─────────── */
.zone-segments {
  display: grid;
  flex: 1;
  width: 100%;
  max-width: 100%;
  gap: 1px;
  /* padding: 12px; */
  padding-top: 0;
  /* border-radius: 8px; */
  overflow: visible;
  /* Allow wrapping for skills with many segments */
  grid-auto-flow: row;
}

.zone-segment {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  /* border: 1px dashed rgba(255, 200, 80, 0.3); */
  /* border-radius: 8px; */
  background: rgba(30, 16, 3, 0.4);
  color: rgba(224, 72, 1, 0.6);
  font-size: clamp(0.8rem, min(4vw, 3cqw), 5.5rem);
  font-family: "Coiny", sans-serif;
  /* opacity: 0.6; */
  cursor: pointer;
  transition:
    background 0.12s,
    border-color 0.12s,
    color 0.12s,
    transform 0.1s;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 4px;
}

.segment-hover {
  border-color: rgba(255, 200, 80, 0.85);
  background: rgba(232, 168, 32, 0.35);
  color: var(--text-light);
  transform: scale(1.04);
  /* border-style: solid; */
  opacity: 0.85;
}

.segment-used-dots {
  position: absolute;
  top: 3px;
  left: 5px;
  display: flex;
  gap: 4px;
  pointer-events: none;
}

.segment-used-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: rgba(255, 220, 120, 0.45);

  pointer-events: none;
}

/* ── Panel drawer transition ──────────────────────────── */
.panel-drawer-enter-active {
  transition: transform 400ms cubic-bezier(0.16, 1, 0.3, 1);
}

.panel-drawer-enter-from,
.panel-drawer-leave-to {
  transform: translateY(-50%);
}

/* ── Slide-edit transition (right to left) ──────────── */
.slide-edit-enter-active,
.slide-edit-leave-active {
  transition: all 300ms cubic-bezier(0.16, 1, 0.3, 1);
}
.slide-edit-enter-from {
  transform: translateX(60px);
  opacity: 0;
}
.slide-edit-leave-to {
  transform: translateX(-60px);
  opacity: 0;
}

/* ── Shared picker styles ─────────────────────────── */
.picker-panel {
  /* border: 2px solid var(--text-light); */
  /* background: var(--track-red); */
  /* border-radius: 28px; */
  width: 90%;
  max-width: 600px;
  max-height: 80dvh;
  overflow-y: auto;
}

/* When panel fills the entire picker screen */
.picker-panel--full {
  width: 100%;
  max-width: 100%;
  max-height: 100%;
  border-radius: inherit;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}

/* Report body in full panel */
.picker-panel--full > .report-body {
  width: 100%;
  max-width: 100%;
  flex: 1;
  overflow-y: auto;
}

.picker-screen--modal {
  margin: 0;
  border-radius: 0;
  align-items: center;
  justify-content: center;
  padding: 0;
}

/* ── Zone skill icon (drop zones) ───────────────── */
.zone-skill-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  mix-blend-mode: screen;
  opacity: 0.7;
  flex-shrink: 0;
  vertical-align: middle;
  margin-right: 0.25rem;
}

.main-content,
.live-screen {
  min-height: 0;
  flex: 1;
}
.live-screen {
  overflow: hidden;
}
.zones-container {
  flex: 1 1 0;
  min-height: 0;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
}
.drop-zone {
  min-height: 0;
}
.zones-container--grid .drop-zone {
  min-height: 0;
}
.students-row {
  max-height: none;
  padding: calc(12px * var(--pill-density-scale, 1)) 15px
    calc(12px * var(--pill-density-scale, 1) + env(safe-area-inset-bottom));
}
@media (pointer: coarse) {
  .students-row {
    padding-bottom: max(40px, calc(16px + env(safe-area-inset-bottom)));
  }
}
.students-row-center {
  min-width: 0;
  max-height: 100%;
  overflow-y: auto;
  scrollbar-width: thin;
}
.student-wrapper {
  border-radius: 16px;
}
.student-bubble {
  display: flex;
  align-items: center;
  gap: calc(0.4rem * var(--pill-density-scale, 1));
  filter: none;
}
.student-label {
  background: var(--student-bg);
  color: var(--text-light);
  border-radius: 5px;
  padding: calc(0.15rem * var(--pill-density-scale, 1))
    calc(0.3rem * var(--pill-density-scale, 1));
}
.session-drop,
.absent-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.2rem;
  min-width: 48px;
  min-height: 48px;
  color: var(--text-light);
}
.session-drop {
  border: 1px dashed var(--text-light);
  border-radius: 8px;
  padding: 0.3rem;
}
.session-drop small,
.absent-zone small {
  font-size: 0.65rem;
}
.top-bar {
  flex-wrap: wrap;
  gap: 0.3rem;
}
.top-bar-center {
  flex-wrap: wrap;
}
@media (max-width: 700px) {
  .top-bar {
    margin: 4px;
  }
  .students-row {
    gap: 4px;
  }
  .students-row-right {
    gap: 3px;
  }
}

.live-screen {
  background: var(--surface-muted);
  justify-content: flex-start;
}
.drop-zone {
  background: transparent;
}
.zone-segment {
  --zone-fill: color-mix(in srgb, var(--surface-muted) 88%, var(--text-muted));
  color: color-mix(in srgb, var(--text-muted) 18%, var(--zone-fill));
  background: var(--zone-fill);
}
.segment-hover {
  color: #ffffff;
  background: var(--drop-highlight);
}
.rubric-criteria {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 0.4rem;
  flex: 1;
  padding: 0.5rem;
}
.rubric-column {
  display: flex;
  flex-direction: column;
  gap: 3px;
  text-align: center;
}
.rubric-column .zone-segment {
  min-height: 40px;
  font-size: 1.25rem;
}
.student-bubble,
.student-bubble-preview {
  color: var(--text-light);
  filter: none;
  background: color-mix(
    in srgb,
    var(--pill-base-color, var(--class-accent)) var(--student-color-keep, 100%),
    #081018
  ) !important;
}
.student-label {
  background: transparent;
  color: var(--student-ink, #ffffff);
}
.student-bubble :deep(.student-avatar) {
  filter: none;
}

.fab {
  background: var(--surface-muted);
  color: var(--text-light);
  transition: border-color 0.2s;
}
.fab--filled {
  border-color: var(--accent);
}
.fab--modal-open {
  background: var(--student-bg);
}
.fab--modal-report {
  background: var(--accent);
  color: var(--surface);
}
.zone-segment,
.zone-name,
.student-label {
  transition: none;
}
.drop-zone {
  transition:
    border-color 0.18s,
    transform 0.15s;
}
.priority-reduce {
  display: inline-flex;
  align-items: center;
  padding: 0.2rem;
  border: 0;
  background: transparent;
  color: var(--student-ink);
}
.students-row-right {
  flex-shrink: 0;
}
/* Evaluation targets share the available height instead of extending the page. */
.zones-container--grid {
  grid-auto-rows: minmax(0, 1fr);
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.drop-zone { min-width: 0; flex-basis: 0; }
.zone-segments {
  min-height: 0;
  grid-auto-rows: minmax(0, 1fr);
  container-type: size;
}
.zone-segment {
  min-height: 0;
  padding: 2px;
  font-size: clamp(0.65rem, min(4vw, 60cqh), 5.5rem);
}
.zone-header { padding: 4px 8px; }
.zone-name { min-width: 0; overflow: hidden; white-space: nowrap; }
.zone-skill-name, .zone-eval-name { overflow: hidden; text-overflow: ellipsis; }
.rubric-criteria { min-height: 0; grid-auto-rows: minmax(0, 1fr); }
.rubric-column { min-height: 0; min-width: 0; }
.rubric-column .zone-segment { min-height: 0; flex: 1 1 0; font-size: clamp(0.65rem, 1.8vh, 1.25rem); }
.student-bubble--photo {
  height: calc(42px * var(--pill-scale, 1) * var(--pill-density-scale, 1));
  padding-block: 0;
  padding-left: 0;
  overflow: hidden;
}
.student-bubble--photo :deep(.student-avatar) {
  width: calc(42px * var(--pill-scale, 1) * var(--pill-density-scale, 1));
  height: calc(42px * var(--pill-scale, 1) * var(--pill-density-scale, 1));
  flex: 0 0 calc(42px * var(--pill-scale, 1) * var(--pill-density-scale, 1));
  border-radius: 0;
}
.student-bubble--photo :deep(.student-avatar img) {
  border-radius: 0;
  object-position: center 38%;
  transform: scale(2.112);
}
/* Observation categories reveal two signed drop areas while a student hovers. */
.observation-zone { position: relative; min-width: 0; min-height: 0; overflow: hidden; background: var(--surface-muted); }
.observation-label {
  position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center;
  padding: 0.3rem; color: var(--text-light); text-align: center; pointer-events: none;
  font-weight: 700; font-size: clamp(0.75rem, 2vw, 1.5rem); transition: opacity 120ms ease;
}
.observation-zone-hover .observation-label { opacity: 0.1; }
.observation-half { position: absolute; left: 0; right: 0; height: 50%; display: flex; justify-content: center; padding: 4px; box-sizing: border-box; color: var(--text-muted); }
.observation-positive { top: 0; align-items: flex-start; }
.observation-negative { bottom: 0; align-items: flex-end; }
.observation-half > span { pointer-events: none; font-size: 1.2rem; line-height: 1; }
.observation-zone-hover .observation-positive { background: color-mix(in srgb, #55b880 12%, transparent); border-bottom: 1px solid var(--border-color); }
.observation-zone-hover .observation-negative { background: color-mix(in srgb, var(--danger) 10%, transparent); }
.observation-zone-hover .observation-half { align-items: center; }
.observation-zone-hover .observation-half > span { font-size: clamp(1rem, 5cqh, 2.5rem); }
.observation-half.observation-half-hover { background: var(--drop-highlight); color: white; }
@media (prefers-reduced-motion: reduce) { .observation-label { transition: none; } }
.students-row-left { align-self: stretch; justify-content: flex-start; gap: 0.5rem; }
.students-row-left > .special-drop {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  min-width: 44px;
  height: 44px;
  min-height: 44px;
  padding: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--text-light);
  cursor: pointer;
}
.live-screen--special-zones {
  padding-left: 88px;
  box-sizing: border-box;
}
.special-eval-zones {
  position: absolute;
  inset: 0 auto 8px 8px;
  width: 68px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
}
.special-eval-zones > .special-drop {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface-muted) 88%, var(--text-muted));
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.special-eval-zones > .special-drop--hover {
  background: var(--drop-highlight);
  color: #ffffff;
}
</style>
;
