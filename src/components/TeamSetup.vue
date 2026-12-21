<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from "vue";
import { distributeByAbility, studentName, belongsTo } from "../lib/domain";
import { compareStudents } from "../lib/studentOrder";
import {
  encodeTeamColor,
  defaultBatchLabel,
  deleteTeamBatchFromDb,
  updateTeamBatchMetaInDb,
  writeLocalBatchMeta,
} from "../lib/teamInventory";
import { preferences } from "../stores/preferences";
import { mutate } from "../lib/data";
import { supabase } from "../supabase";
import { Shuffle, Plus, X, Pin, Clock, PenIcon, Check } from "@lucide/vue";
import RangeInput from "./RangeInput.vue";
import { userId } from "../stores/auth";

const props = defineProps({
  students: {
    type: Array,
    required: true,
  },
  allStudents: {
    type: Array,
    default: () => [],
  },
  classes: {
    type: Array,
    default: () => [],
  },
  checkedClassIds: {
    type: Set,
    default: () => new Set(),
  },
  activeEvalTitle: {
    type: String,
    default: "",
  },
  teamInventory: {
    type: Array,
    default: () => [],
  },
  activeBatchId: {
    type: String,
    default: null,
  },
  teamsActive: {
    type: Boolean,
    default: false,
  },
  sortContext: {
    type: Object,
    default: () => ({ sortBy: "classNumber" }),
  },
});

const emit = defineEmits(["done", "cancel", "inventory-changed"]);

// Format student name matching the teacher's active preference in LiveSession
function formatStudentName(student) {
  if (!student) return "";
  return studentName(student, preferences) || student.firstname || "";
}

function getSortedTeamStudents(teamStudents = []) {
  const effectiveSort =
    props.sortContext?.sortBy === "team"
      ? "classNumber"
      : props.sortContext?.sortBy || "classNumber";
  return [...teamStudents].sort((a, b) =>
    compareStudents(a, b, { ...props.sortContext, sortBy: effectiveSort }),
  );
}

// Inventory & editor state
const loadedBatchId = ref(null); // null = new unsaved composition, string = editing existing inventory batch
const showAllGroupsInventory = ref(false);
const editingBatchId = ref(null);
const editingBatchLabel = ref("");
const inventoryBusyId = ref(null);
const labelInputRef = ref(null);

const activeGroupIds = computed(() => {
  const ids = new Set(props.checkedClassIds);
  if (ids.size === 0) {
    for (const s of props.students) {
      for (const cid of s.class_ids || [s.class_id]) {
        if (cid) ids.add(cid);
      }
    }
  }
  return ids;
});

const activeClassNames = computed(() =>
  [...activeGroupIds.value]
    .map((cid) => props.classes.find((c) => c.id === cid)?.name)
    .filter(Boolean),
);

const displayedInventory = computed(() => {
  const base =
    showAllGroupsInventory.value || activeGroupIds.value.size === 0
      ? props.teamInventory
      : props.teamInventory.filter(
          (batch) =>
            batch.classIds.length === 0 ||
            batch.classIds.some((cid) => activeGroupIds.value.has(cid)),
        );
  return base.map((batch) => {
    const override = optimisticBatchMeta.value[batch.id];
    if (!override) return batch;
    return {
      ...batch,
      ...override,
      ephemeral: override.pinned ? false : true,
    };
  });
});

const pinnedInventory = computed(() =>
  displayedInventory.value.filter((b) => b.pinned),
);

const ephemeralInventory = computed(() =>
  displayedInventory.value.filter((b) => !b.pinned),
);

const optimisticBatchMeta = ref({});

const hiddenGroupInventoryCount = computed(
  () => props.teamInventory.length - displayedInventory.value.length,
);

function loadBatchIntoEditor(batch) {
  if (!batch) return;
  loadedBatchId.value = batch.id;
  error.value = null;

  const presentById = new Map(props.students.map((s) => [s.id, s]));
  const allById = new Map(
    (props.allStudents.length ? props.allStudents : props.students).map((s) => [
      s.id,
      s,
    ]),
  );

  // Check if this batch belongs to currently selected students or another group
  const hasOverlapWithCurrent = Object.keys(batch.studentTeamMap || {}).some(
    (sid) => presentById.has(sid),
  );
  const poolById = hasOverlapWithCurrent ? presentById : allById;

  const assignedIds = new Set();
  const hydratedTeams = batch.teams.map((t, idx) => {
    const members = [];
    for (const [sid, tid] of Object.entries(batch.studentTeamMap || {})) {
      if (tid === t.id && poolById.has(sid)) {
        members.push(poolById.get(sid));
        assignedIds.add(sid);
      }
    }
    return {
      id: t.id,
      name: t.name,
      color: t.color || teamColors[idx % teamColors.length],
      students: members,
    };
  });

  generatedTeams.value = hydratedTeams;
  if (hydratedTeams.length >= 2) {
    teamCount.value = hydratedTeams.length;
  }

  // Any currently selected student not in this saved batch goes cleanly into "Sans équipe"
  if (hasOverlapWithCurrent) {
    unassignedStudents.value = props.students.filter(
      (s) => !assignedIds.has(s.id),
    );
  } else {
    unassignedStudents.value = [];
  }
}

function startNewComposition() {
  loadedBatchId.value = null;
  unassignedStudents.value = [];
  generateTeams();
}

// Load active/matching teams on mount instead of wiping existing teams
onMounted(() => {
  if (props.students.length === 0) return;

  const activeBatch =
    props.activeBatchId &&
    props.teamInventory.find((b) => b.id === props.activeBatchId);

  const activeMatchesCurrentGroup =
    activeBatch &&
    (activeBatch.classIds.some((cid) => activeGroupIds.value.has(cid)) ||
      Object.keys(activeBatch.studentTeamMap || {}).some((sid) =>
        props.students.some((s) => s.id === sid),
      ));

  if (activeBatch && activeMatchesCurrentGroup) {
    loadBatchIntoEditor(activeBatch);
    return;
  }

  const latestGroupBatch = displayedInventory.value[0];
  if (latestGroupBatch && props.teamsActive) {
    loadBatchIntoEditor(latestGroupBatch);
    return;
  }

  generateTeams();
});

// Team generation settings
const teamMode = ref("count"); // 'count' (number of teams) or 'size' (students per team)
const teamCount = ref(3);
const teamSize = ref(5);
const separationMethod = ref("random"); // 'random', 'strength', 'gender'
const genderGrouping = ref("separate"); // 'separate' (group together) or 'mix' (blend genders)

// Team colors palette - basic sports jersey colors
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

// Animal names and qualities for team naming
const animalNames = [
  "Faucons",
  "Serpents",
  "Loups",
  "Aigles",
  "Tigres",
  "Lions",
  "Ours",
  "Renards",
  "Panthères",
  "Requins",
  "Hiboux",
  "Cerfs",
  "Vautours",
  "Jaguars",
  "Corbeaux",
];

const qualities = [
  "audacieux",
  "agiles",
  "féroces",
  "rapides",
  "puissants",
  "rusés",
  "courageux",
  "vigilants",
  "intrépides",
  "majestueux",
  "déterminés",
  "sauvages",
  "stratégiques",
  "invincibles",
  "redoutables",
];

function generateRandomTeamName(usedNames = new Set()) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const animal = animalNames[Math.floor(Math.random() * animalNames.length)];
    const quality = qualities[Math.floor(Math.random() * qualities.length)];
    const candidate = `${animal} ${quality}`;
    if (!usedNames.has(candidate)) return candidate;
  }
  const animal = animalNames[Math.floor(Math.random() * animalNames.length)];
  const quality = qualities[Math.floor(Math.random() * qualities.length)];
  return `${animal} ${quality}`;
}

function pickNextTeamColor() {
  const used = new Set(
    generatedTeams.value.map((_, idx) => getTeamColor(idx)?.toUpperCase()),
  );
  const available = teamColors.find((c) => !used.has(c.toUpperCase()));
  return (
    available || teamColors[generatedTeams.value.length % teamColors.length]
  );
}

// Add a new team box (via + hotzone drop or click) without redistributing existing teams
function createNewTeamWithStudent(student = null) {
  const usedNames = new Set(generatedTeams.value.map((t) => t.name));
  const newTeam = {
    id: `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: generateRandomTeamName(usedNames),
    color: pickNextTeamColor(),
    students: student ? [student] : [],
  };
  generatedTeams.value.push(newTeam);
}

// Destroy a single team box and release its students into "Sans équipe" without touching other teams
function destroyTeam(teamIndex) {
  const removed = generatedTeams.value[teamIndex];
  if (!removed) return;
  const existingUnassigned = new Set(unassignedStudents.value.map((s) => s.id));
  for (const st of removed.students || []) {
    if (!existingUnassigned.has(st.id)) {
      unassignedStudents.value.push(st);
      existingUnassigned.add(st.id);
    }
  }
  if (showColorPicker.value === teamIndex) {
    showColorPicker.value = null;
  }
  generatedTeams.value.splice(teamIndex, 1);
}

// Generated teams preview
const generatedTeams = ref([]);
const saving = ref(false);
const error = ref(null);
const showColorPicker = ref(null); // Track which team's color picker is open

// Unassigned students (dropped in empty space)
const unassignedStudents = ref([]);

// Generate teams based on settings
async function generateTeams() {
  error.value = null;

  if (props.students.length === 0) {
    error.value = "No students available to create teams.";
    return;
  }

  // Get IDs of unassigned students to exclude them from team generation
  const unassignedIds = new Set(unassignedStudents.value.map((s) => s.id));

  const numTeams =
    teamMode.value === "count"
      ? teamCount.value
      : Math.ceil(props.students.length / teamSize.value);

  if (numTeams <= 0) {
    error.value = "Invalid team configuration.";
    return;
  }

  // Prepare students with additional data, excluding unassigned ones
  let studentsWithInfo = props.students.filter((s) => !unassignedIds.has(s.id));

  if (
    ["strength", "ability-balanced", "ability-similar"].includes(
      separationMethod.value,
    )
  ) {
    studentsWithInfo = [...studentsWithInfo].sort(
      (a, b) => (b.ability_level ?? -1) - (a.ability_level ?? -1),
    );
  } else if (separationMethod.value === "gender") {
    // Group by gender first
    const males = studentsWithInfo.filter((s) => s.gender === "M");
    const females = studentsWithInfo.filter((s) => s.gender === "F");
    const others = studentsWithInfo.filter(
      (s) => s.gender !== "M" && s.gender !== "F",
    );

    if (genderGrouping.value === "separate") {
      // Group genders together: all males, then all females, then others
      studentsWithInfo = [...males, ...females, ...others];
    } else {
      // Mix genders: keep them separate for now, will distribute evenly in distribution phase
      // Don't concatenate - we'll handle distribution separately
      studentsWithInfo = []; // Will be handled in distribution logic
    }
  } else {
    // Random shuffle
    studentsWithInfo = studentsWithInfo.sort(() => Math.random() - 0.5);
  }

  // Distribute students into teams with random animal names
  const usedNames = new Set();
  const teams = Array.from({ length: numTeams }, (_, i) => {
    const name = generateRandomTeamName(usedNames);
    usedNames.add(name);
    return {
      id: `temp-${i}`,
      name,
      color: teamColors[i % teamColors.length],
      students: [],
    };
  });

  // Distribution strategy based on separation method
  if (
    separationMethod.value === "gender" &&
    genderGrouping.value === "separate"
  ) {
    // For gender separate mode: each team must contain ONLY one gender
    // Strategy: assign entire teams to specific genders

    // Get unassigned student IDs to exclude them
    const unassignedIds = new Set(unassignedStudents.value.map((s) => s.id));

    // Separate by gender, excluding unassigned students
    const males = props.students.filter(
      (s) => s.gender === "M" && !unassignedIds.has(s.id),
    );
    const females = props.students.filter(
      (s) => s.gender === "F" && !unassignedIds.has(s.id),
    );
    const others = props.students.filter(
      (s) => s.gender !== "M" && s.gender !== "F" && !unassignedIds.has(s.id),
    );

    // Shuffle each gender group for randomness
    const shuffledMales = males.sort(() => Math.random() - 0.5);
    const shuffledFemales = females.sort(() => Math.random() - 0.5);
    const shuffledOthers = others.sort(() => Math.random() - 0.5);

    // Create gender groups with their counts
    const genderGroups = [];
    if (shuffledMales.length > 0)
      genderGroups.push({ gender: "M", students: shuffledMales });
    if (shuffledFemales.length > 0)
      genderGroups.push({ gender: "F", students: shuffledFemales });
    if (shuffledOthers.length > 0)
      genderGroups.push({ gender: "O", students: shuffledOthers });

    // Sort by count descending (most numerous first)
    genderGroups.sort((a, b) => b.students.length - a.students.length);

    // Assign teams to genders
    // If we have more teams than gender groups, distribute extra teams to larger groups
    let teamIndex = 0;

    // First pass: give at least one team to each gender group
    for (const group of genderGroups) {
      if (teamIndex < numTeams) {
        // Calculate how many teams this gender should get
        // Proportional to their count
        const remainingTeams = numTeams - teamIndex;
        const remainingGroups =
          genderGroups.length - genderGroups.indexOf(group);

        // Give this group teams proportional to their size
        const totalRemainingStudents = genderGroups
          .slice(genderGroups.indexOf(group))
          .reduce((sum, g) => sum + g.students.length, 0);

        let teamsForThisGender = Math.max(
          1,
          Math.round(
            (group.students.length / totalRemainingStudents) * remainingTeams,
          ),
        );

        // Ensure we don't exceed remaining teams
        teamsForThisGender = Math.min(teamsForThisGender, remainingTeams);

        // Distribute students across assigned teams
        const studentsPerTeam = Math.ceil(
          group.students.length / teamsForThisGender,
        );

        for (let t = 0; t < teamsForThisGender && teamIndex < numTeams; t++) {
          const startIdx = t * studentsPerTeam;
          const endIdx = Math.min(
            startIdx + studentsPerTeam,
            group.students.length,
          );
          const teamStudents = group.students.slice(startIdx, endIdx);

          if (teamStudents.length > 0) {
            teams[teamIndex].students = teamStudents;
            teamIndex++;
          }
        }
      }
    }

    // If there are still empty teams (shouldn't happen normally), leave them empty
  } else if (
    separationMethod.value === "gender" &&
    genderGrouping.value === "mix"
  ) {
    // For gender mix mode: distribute genders to create balanced team sizes
    const unassignedIds = new Set(unassignedStudents.value.map((s) => s.id));

    const males = props.students.filter(
      (s) => s.gender === "M" && !unassignedIds.has(s.id),
    );
    const females = props.students.filter(
      (s) => s.gender === "F" && !unassignedIds.has(s.id),
    );
    const others = props.students.filter(
      (s) => s.gender !== "M" && s.gender !== "F" && !unassignedIds.has(s.id),
    );

    // Shuffle each gender group for randomness
    const shuffledMales = males.sort(() => Math.random() - 0.5);
    const shuffledFemales = females.sort(() => Math.random() - 0.5);
    const shuffledOthers = others.sort(() => Math.random() - 0.5);

    // Distribute each gender by always adding to the smallest team
    function distributeToSmallestTeams(students) {
      students.forEach((student) => {
        // Find the team with the fewest students
        let smallestTeamIndex = 0;
        let smallestSize = teams[0].students.length;

        for (let i = 1; i < numTeams; i++) {
          if (teams[i].students.length < smallestSize) {
            smallestSize = teams[i].students.length;
            smallestTeamIndex = i;
          }
        }

        teams[smallestTeamIndex].students.push(student);
      });
    }

    // Distribute each gender group
    distributeToSmallestTeams(shuffledMales);
    distributeToSmallestTeams(shuffledFemales);
    distributeToSmallestTeams(shuffledOthers);
  } else {
    // For all other modes (random, strength): distribute round-robin for even spread
    studentsWithInfo.forEach((student, index) => {
      const teamIndex = index % numTeams;
      teams[teamIndex].students.push(student);
    });
  }

  if (
    ["strength", "ability-balanced", "ability-similar"].includes(
      separationMethod.value,
    )
  ) {
    const groups = distributeByAbility(
      studentsWithInfo,
      numTeams,
      separationMethod.value === "ability-similar",
    );
    teams.forEach((team, index) => {
      team.students = groups[index];
    });
  }
  generatedTeams.value = teams;
}

// Drag and drop state (pointer-based)
const dragState = ref(null);
const isDraggingOverUnassigned = ref(false);
const isDraggingOverAddHotzone = ref(false);
const hoveredTeamIndex = ref(-1);
const dragGhost = ref(null);

function onDragStart(e, student, fromTeamIndex) {
  if (dragState.value || e.isPrimary === false || e.button !== 0) return; // one primary pointer
  e.preventDefault();

  const rect = e.currentTarget.getBoundingClientRect();

  // Create drag ghost element
  const ghost = document.createElement("div");
  ghost.className = "student-pill drag-ghost";
  ghost.textContent = formatStudentName(student);
  ghost.style.position = "fixed";
  ghost.style.left = e.clientX - rect.width / 2 + "px";
  ghost.style.top = e.clientY - rect.height / 2 + "px";
  ghost.style.pointerEvents = "none";
  ghost.style.zIndex = "9999";
  const sourceStyle = getComputedStyle(e.currentTarget);
  ghost.style.backgroundColor = sourceStyle.backgroundColor;
  ghost.style.color = sourceStyle.color;
  ghost.style.font = sourceStyle.font;
  ghost.style.opacity = "1";
  ghost.style.transform = "scale(1.1)";
  document.body.appendChild(ghost);
  dragGhost.value = ghost;

  dragState.value = {
    pointerId: e.pointerId,
    student,
    fromTeamIndex,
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

function onDragMove(e) {
  if (!dragState.value || e.pointerId !== dragState.value.pointerId) return;
  e.preventDefault();

  dragState.value.currentX = e.clientX;
  dragState.value.currentY = e.clientY;

  // Update ghost position
  if (dragGhost.value) {
    dragGhost.value.style.left = e.clientX - dragState.value.width / 2 + "px";
    dragGhost.value.style.top = e.clientY - dragState.value.height / 2 + "px";
  }

  // Hit-test drop zones
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const addHotzone = el?.closest("[data-add-team-hotzone]");
  const unassignedTray = el?.closest("[data-unassigned-tray]");
  const teamCard = el?.closest("[data-team-index]");
  const teamsColumn = el?.closest(".teams-column");

  isDraggingOverAddHotzone.value = Boolean(addHotzone);
  if (addHotzone) {
    hoveredTeamIndex.value = -1;
    isDraggingOverUnassigned.value = false;
  } else if (teamCard) {
    hoveredTeamIndex.value = Number(teamCard.dataset.teamIndex);
    isDraggingOverUnassigned.value = false;
  } else if (unassignedTray || teamsColumn) {
    hoveredTeamIndex.value = -1;
    isDraggingOverUnassigned.value = true;
  } else {
    hoveredTeamIndex.value = -1;
    isDraggingOverUnassigned.value = false;
  }
}

onBeforeUnmount(() => {
  onDragCancel();
  // Flush any in-progress label edit if user closes modal while input is focused
  if (editingBatchId.value) {
    const batch = displayedInventory.value.find(
      (b) => b.id === editingBatchId.value,
    );
    if (batch) {
      saveBatchLabel(batch);
    }
  }
});

function onDragCancel(e) {
  if (e && dragState.value && e.pointerId !== dragState.value.pointerId) return;
  document.body.style.touchAction = "";
  document.body.style.userSelect = "";
  document.removeEventListener("pointermove", onDragMove);
  document.removeEventListener("pointerup", onDragEnd);
  document.removeEventListener("pointercancel", onDragCancel);

  // Remove ghost
  if (dragGhost.value) {
    dragGhost.value.remove();
    dragGhost.value = null;
  }

  dragState.value = null;
  hoveredTeamIndex.value = -1;
  isDraggingOverAddHotzone.value = false;
  isDraggingOverUnassigned.value = false;
}

function removeStudentFromSource(student, fromTeamIndex) {
  if (fromTeamIndex === -1) {
    const idx = unassignedStudents.value.findIndex((s) => s.id === student.id);
    if (idx !== -1) unassignedStudents.value.splice(idx, 1);
  } else {
    const fromTeam = generatedTeams.value[fromTeamIndex];
    if (!fromTeam) return;
    const idx = fromTeam.students.findIndex((s) => s.id === student.id);
    if (idx !== -1) fromTeam.students.splice(idx, 1);
  }
}

function onDragEnd(e) {
  if (!dragState.value || e.pointerId !== dragState.value.pointerId) return;
  dragState.value.currentX = e.clientX;
  dragState.value.currentY = e.clientY;
  document.body.style.touchAction = "";
  document.body.style.userSelect = "";
  document.removeEventListener("pointermove", onDragMove);
  document.removeEventListener("pointerup", onDragEnd);
  document.removeEventListener("pointercancel", onDragCancel);

  // Remove ghost
  if (dragGhost.value) {
    dragGhost.value.remove();
    dragGhost.value = null;
  }

  if (!dragState.value) return;

  const { student, fromTeamIndex, currentX, currentY } = dragState.value;

  // Check where we dropped
  const dropEl = document.elementFromPoint(currentX, currentY);
  const addHotzone = dropEl?.closest("[data-add-team-hotzone]");
  const teamCard = dropEl?.closest("[data-team-index]");
  const unassignedTray = dropEl?.closest("[data-unassigned-tray]");
  const teamsColumn = dropEl?.closest(".teams-column");

  if (addHotzone) {
    // Dropped on the + hotzone → create a brand-new team with this student
    removeStudentFromSource(student, fromTeamIndex);
    createNewTeamWithStudent(student);
  } else if (teamCard) {
    const toTeamIndex = Number(teamCard.dataset.teamIndex);
    if (
      Number.isInteger(toTeamIndex) &&
      toTeamIndex >= 0 &&
      toTeamIndex < generatedTeams.value.length &&
      toTeamIndex !== fromTeamIndex
    ) {
      removeStudentFromSource(student, fromTeamIndex);
      generatedTeams.value[toTeamIndex].students.push(student);
    }
  } else if ((unassignedTray || teamsColumn) && fromTeamIndex !== -1) {
    // Dropped in "Sans équipe" tray or empty space → release into unassigned tray
    removeStudentFromSource(student, fromTeamIndex);
    if (!unassignedStudents.value.some((s) => s.id === student.id)) {
      unassignedStudents.value.push(student);
    }
  }

  dragState.value = null;
  hoveredTeamIndex.value = -1;
  isDraggingOverAddHotzone.value = false;
  isDraggingOverUnassigned.value = false;
}

function updateTeamName(teamIndex, newName) {
  generatedTeams.value[teamIndex].name = newName;
}

// Reshuffle teams with current settings (random assignment while respecting constraints)
async function reshuffleTeams() {
  if (generatedTeams.value.length === 0) return;

  // Save current team names
  const teamNames = generatedTeams.value.map((t) => t.name);

  // Regenerate teams with current settings (this will shuffle and redistribute)
  await generateTeams();

  // Restore team names
  generatedTeams.value.forEach((team, index) => {
    if (teamNames[index]) {
      team.name = teamNames[index];
    }
  });
}

// Save teams to database (goes to inventory as Ephemeral 24h by default, or preserves Pinned state if updating an existing batch)
async function applyTeams() {
  if (generatedTeams.value.length === 0) {
    error.value = "Créez au moins une équipe avant d'appliquer.";
    return;
  }

  saving.value = true;
  error.value = null;

  try {
    // Use displayedInventory so optimistic pin/rename state is always included
    const existingBatch = loadedBatchId.value
      ? displayedInventory.value.find((b) => b.id === loadedBatchId.value)
      : null;

    // Include unblurred label edit if user clicked Appliquer directly from the rename field
    const pendingLabel =
      existingBatch &&
      editingBatchId.value === existingBatch.id &&
      editingBatchLabel.value.trim()
        ? editingBatchLabel.value.trim()
        : null;
    if (pendingLabel) {
      editingBatchId.value = null;
    }

    const meta = existingBatch
      ? {
          pinned: Boolean(existingBatch.pinned),
          ephemeral: !existingBatch.pinned,
          label: pendingLabel || existingBatch.label,
          classIds:
            existingBatch.classIds.length > 0
              ? existingBatch.classIds
              : [...activeGroupIds.value],
        }
      : {
          pinned: false,
          ephemeral: true,
          label: defaultBatchLabel({
            evalTitle: props.activeEvalTitle,
            classNames: activeClassNames.value,
          }),
          classIds: [...activeGroupIds.value],
        };

    const newBatchId = await mutate(
      supabase.rpc("tu_save_teams", {
        teams: generatedTeams.value.map((team, idx) => ({
          name: team.name,
          color: encodeTeamColor(getTeamColor(idx), meta),
          student_ids: team.students.map((s) => s.id),
        })),
      }),
    );

    // Sync local metadata cache immediately for the newly saved batch ID
    writeLocalBatchMeta(newBatchId, meta);

    if (existingBatch) {
      await deleteTeamBatchFromDb(supabase, existingBatch).catch((err) =>
        console.warn("Could not remove superseded batch:", err),
      );
    }

    loadedBatchId.value = newBatchId;
    emit("done", newBatchId);
  } catch (e) {
    error.value = e.message;
    console.error("Failed to save teams:", e);
  } finally {
    saving.value = false;
  }
}

// Inventory item actions: select, pin/unpin, rename, destroy
function selectInventoryBatch(batch) {
  loadBatchIntoEditor(batch);
  emit("inventory-changed", batch.id);
}

async function togglePinBatch(batch) {
  if (inventoryBusyId.value) return;
  const nextPinned = !batch.pinned;
  const suggestedLabel =
    nextPinned && !batch.customLabel
      ? defaultBatchLabel({
          evalTitle: props.activeEvalTitle,
          classNames: batch.classNames.length
            ? batch.classNames
            : activeClassNames.value,
          date: batch.createdAt ? new Date(batch.createdAt) : new Date(),
        })
      : batch.label;

  // Immediate optimistic update so the pin icon & Pérenne/Éphémère group flip instantly
  optimisticBatchMeta.value = {
    ...optimisticBatchMeta.value,
    [batch.id]: {
      pinned: nextPinned,
      label: suggestedLabel,
    },
  };

  // Also select this batch when pinning so clicking Appliquer updates/activates this pinned batch
  if (nextPinned && loadedBatchId.value !== batch.id) {
    loadBatchIntoEditor({ ...batch, pinned: true, label: suggestedLabel });
  }

  inventoryBusyId.value = batch.id;
  error.value = null;
  try {
    await updateTeamBatchMetaInDb(supabase, batch, {
      pinned: nextPinned,
      label: suggestedLabel,
    });
    emit("inventory-changed", loadedBatchId.value === batch.id ? batch.id : null);

    // When pinning as perennial, open inline label editor so teacher can name the activity
    if (nextPinned) {
      startEditingBatchLabel({ ...batch, label: suggestedLabel }, suggestedLabel);
    }
  } catch (e) {
    error.value = e.message;
  } finally {
    inventoryBusyId.value = null;
  }
}

function startEditingBatchLabel(batch, initialText = null) {
  editingBatchId.value = batch.id;
  editingBatchLabel.value = initialText ?? batch.label;
  nextTick(() => {
    const el = Array.isArray(labelInputRef.value)
      ? labelInputRef.value[0]
      : labelInputRef.value;
    el?.focus();
    el?.select?.();
  });
}

async function saveBatchLabel(batch) {
  if (editingBatchId.value !== batch.id) return;
  const trimmed = editingBatchLabel.value.trim();
  editingBatchId.value = null;
  if (!trimmed || trimmed === batch.label) return;

  optimisticBatchMeta.value = {
    ...optimisticBatchMeta.value,
    [batch.id]: {
      ...(optimisticBatchMeta.value[batch.id] || { pinned: batch.pinned }),
      label: trimmed,
    },
  };

  // Also select this batch when pinning so clicking Appliquer updates/activates this pinned batch
  if (nextPinned && loadedBatchId.value !== batch.id) {
    loadBatchIntoEditor({ ...batch, pinned: true, label: suggestedLabel });
  }

  inventoryBusyId.value = batch.id;
  error.value = null;
  try {
    await updateTeamBatchMetaInDb(supabase, batch, {
      label: trimmed,
    });
    emit("inventory-changed", loadedBatchId.value === batch.id ? batch.id : null);
  } catch (e) {
    error.value = e.message;
  } finally {
    inventoryBusyId.value = null;
  }
}

async function destroyInventoryBatch(batch) {
  if (inventoryBusyId.value) return;
  // Also select this batch when pinning so clicking Appliquer updates/activates this pinned batch
  if (nextPinned && loadedBatchId.value !== batch.id) {
    loadBatchIntoEditor({ ...batch, pinned: true, label: suggestedLabel });
  }

  inventoryBusyId.value = batch.id;
  error.value = null;
  try {
    await deleteTeamBatchFromDb(supabase, batch);
    if (loadedBatchId.value === batch.id) {
      loadedBatchId.value = null;
    }
    emit("inventory-changed", null);
  } catch (e) {
    error.value = e.message;
  } finally {
    inventoryBusyId.value = null;
  }
}

function cancel() {
  emit("cancel");
}

// Color picker functions
function toggleColorPicker(teamIndex) {
  showColorPicker.value =
    showColorPicker.value === teamIndex ? null : teamIndex;
}

function selectTeamColor(teamIndex, color) {
  generatedTeams.value[teamIndex].color = color;
  showColorPicker.value = null;
}

function getTeamColor(teamIndex) {
  return (
    generatedTeams.value[teamIndex]?.color ||
    teamColors[teamIndex % teamColors.length]
  );
}

function getTeamPillStyle(teamIndex) {
  const color = getTeamColor(teamIndex);
  if (!color) return {};
  const upper = color.toUpperCase();
  const isLightColor = upper === "#FFFFFF" || upper === "#FFD700";
  const isDarkColor = upper === "#000000";
  const mixPct = isLightColor ? "36%" : "50%";
  return {
    border: `3.5px solid ${color}`,
    background: `color-mix(in srgb, ${color} ${mixPct}, #141c24)`,
    boxShadow: isDarkColor
      ? "inset 0 0 0 1px rgba(255, 255, 255, 0.35)"
      : "none",
  };
}
</script>

<template>
  <div class="team-setup-container">
    <!-- 2-Column Layout -->
    <div class="team-setup-layout">
      <!-- Left Column: Settings (1/3) -->
      <div class="settings-column">
        <div class="setting-group">
          <h3 class="setting-label">Équipes</h3>
          <div class="radio-group">
            <label class="radio-option">
              <input
                type="radio"
                v-model="teamMode"
                value="count"
                @change="generateTeams"
              />
              Par nombre
            </label>
            <label class="radio-option">
              <input
                type="radio"
                v-model="teamMode"
                value="size"
                @change="generateTeams"
              />
              Par taille
            </label>
          </div>

          <div v-if="teamMode === 'count'" class="number-input">
            <RangeInput
              v-model:value="teamCount"
              :min="2"
              :max="students.length"
              label="Nombre d'équipes:"
              @change="generateTeams"
            />
          </div>
          <div v-else class="number-input">
            <RangeInput
              v-model:value="teamSize"
              :min="2"
              :max="students.length"
              label="Élèves par équipe:"
              @change="generateTeams"
            />
          </div>
        </div>

        <div class="setting-group">
          <label class="setting-label">Distribution</label>
          <label class="radio-option"
            ><input
              type="radio"
              v-model="separationMethod"
              value="ability-similar"
              @change="generateTeams"
            />
            Niveaux similaires</label
          >
          <div class="radio-group">
            <label class="radio-option">
              <input
                type="radio"
                v-model="separationMethod"
                value="random"
                @change="generateTeams"
              />
              Aléatoire
            </label>
            <label class="radio-option">
              <input
                type="radio"
                v-model="separationMethod"
                value="ability-balanced"
                @change="generateTeams"
              />
              Niveaux équilibrés
            </label>
            <label class="radio-option">
              <input
                type="radio"
                v-model="separationMethod"
                value="gender"
                @change="generateTeams"
              />
              Genre
            </label>
          </div>

          <!-- Gender grouping sub-options -->
          <div v-if="separationMethod === 'gender'" class="sub-options">
            <div class="radio-group radio-group--small">
              <label class="radio-option radio-option--small">
                <input
                  type="radio"
                  v-model="genderGrouping"
                  value="separate"
                  @change="generateTeams"
                />
                Séparer
              </label>
              <label class="radio-option radio-option--small">
                <input
                  type="radio"
                  v-model="genderGrouping"
                  value="mix"
                  @change="generateTeams"
                />
                Mélanger
              </label>
            </div>
          </div>
        </div>

        <!-- Team Inventory Section (Ephemeral 24h vs Perennial Pinned) -->
        <div class="setting-group inventory-section">
          <div class="inventory-header">
            <span class="setting-label">Inventaire</span>
            <div class="inventory-header-actions">
              <button
                v-if="
                  activeGroupIds.size > 0 &&
                  (hiddenGroupInventoryCount > 0 || showAllGroupsInventory)
                "
                type="button"
                class="inventory-filter-btn"
                :class="{ active: showAllGroupsInventory }"
                @click="showAllGroupsInventory = !showAllGroupsInventory"
                title="Filtrer par groupe actif ou afficher tous les groupes"
              >
                {{
                  showAllGroupsInventory
                    ? `Groupe ${activeClassNames.join(", ")}`
                    : `Tous (${teamInventory.length})`
                }}
              </button>
              <button
                type="button"
                class="inventory-new-btn"
                :class="{ active: loadedBatchId === null }"
                @click="startNewComposition"
                title="Générer une nouvelle composition d'équipes"
              >
                <Plus :size="14" :stroke-width="2.5" />
                <span>Nouvelle</span>
              </button>
            </div>
          </div>

          <div v-if="displayedInventory.length === 0" class="inventory-empty">
            Aucune composition sauvegardée pour ce groupe. Cliquez sur « Appliquer » pour l'ajouter (éphémère 24h par défaut, épinglable en pérenne).
          </div>
          <div v-else class="inventory-groups">
            <!-- Section 1: Équipes pérennes (pinned) -->
            <div v-if="pinnedInventory.length > 0" class="inventory-subgroup">
              <div class="inventory-subgroup-label inventory-subgroup-label--pinned">
                <Pin :size="13" />
                <span>Pérennes (conservées)</span>
              </div>
              <div class="inventory-list">
                <div
                  v-for="batch in pinnedInventory"
                  :key="batch.id"
                  class="inventory-item inventory-item--pinned"
                  :class="{
                    'inventory-item--selected': loadedBatchId === batch.id,
                  }"
                  @click="selectInventoryBatch(batch)"
                >
                  <button
                    type="button"
                    class="inventory-pin-btn pinned"
                    aria-pressed="true"
                    :disabled="inventoryBusyId === batch.id"
                    title="Équipe pérenne — cliquer pour désépingler (repasser en éphémère 24h)"
                    @click.stop="togglePinBatch(batch)"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="17"
                      height="17"
                      class="pin-svg pin-svg--filled"
                      aria-hidden="true"
                    >
                      <path
                        d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
                        fill="currentColor"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linejoin="round"
                      />
                      <line
                        x1="12"
                        y1="17"
                        x2="12"
                        y2="22"
                        stroke="currentColor"
                        stroke-width="2.4"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>

                  <div class="inventory-item-body">
                    <div
                      v-if="editingBatchId === batch.id"
                      class="inventory-rename-row"
                      @click.stop
                    >
                      <input
                        ref="labelInputRef"
                        v-model="editingBatchLabel"
                        class="inventory-rename-input"
                        placeholder="Ex: Volley 9 janvier"
                        @blur="saveBatchLabel(batch)"
                        @keydown.enter.prevent="saveBatchLabel(batch)"
                        @keydown.esc.prevent="editingBatchId = null"
                      />
                      <button
                        type="button"
                        class="inventory-icon-btn"
                        title="Valider le nom"
                        @mousedown.prevent="saveBatchLabel(batch)"
                      >
                        <Check :size="14" />
                      </button>
                    </div>
                    <div v-else class="inventory-item-title-row">
                      <span class="inventory-item-title">{{ batch.label }}</span>
                      <button
                        type="button"
                        class="inventory-icon-btn"
                        title="Renommer l'activité"
                        @click.stop="startEditingBatchLabel(batch)"
                      >
                        <PenIcon :size="13" />
                      </button>
                    </div>
                    <div class="inventory-item-meta">
                      <span class="inventory-status-pill inventory-status-pill--pinned">
                        Pérenne
                      </span>
                      <span
                        v-if="showAllGroupsInventory && batch.classNames.length"
                        class="inventory-badge"
                        >{{ batch.classNames.join(", ") }}</span
                      >
                      <span>{{ batch.teams.length }} éq.</span>
                      <span v-if="batch.dateLabel">· {{ batch.dateLabel }}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="inventory-delete-btn"
                    :disabled="inventoryBusyId === batch.id"
                    title="Détruire cette composition d'équipes"
                    @click.stop="destroyInventoryBatch(batch)"
                  >
                    <X :size="16" :stroke-width="2.5" />
                  </button>
                </div>
              </div>
            </div>

            <!-- Section 2: Équipes éphémères (24h) -->
            <div v-if="ephemeralInventory.length > 0" class="inventory-subgroup">
              <div class="inventory-subgroup-label">
                <Clock :size="13" />
                <span>Éphémères (auto-supprimées 24h)</span>
              </div>
              <div class="inventory-list">
                <div
                  v-for="batch in ephemeralInventory"
                  :key="batch.id"
                  class="inventory-item inventory-item--ephemeral"
                  :class="{
                    'inventory-item--selected': loadedBatchId === batch.id,
                  }"
                  @click="selectInventoryBatch(batch)"
                >
                  <button
                    type="button"
                    class="inventory-pin-btn"
                    aria-pressed="false"
                    :disabled="inventoryBusyId === batch.id"
                    title="Épingler cette composition pour la garder de façon pérenne"
                    @click.stop="togglePinBatch(batch)"
                  >
                    <Pin :size="16" />
                  </button>

                  <div class="inventory-item-body">
                    <div
                      v-if="editingBatchId === batch.id"
                      class="inventory-rename-row"
                      @click.stop
                    >
                      <input
                        ref="labelInputRef"
                        v-model="editingBatchLabel"
                        class="inventory-rename-input"
                        placeholder="Ex: Volley 9 janvier"
                        @blur="saveBatchLabel(batch)"
                        @keydown.enter.prevent="saveBatchLabel(batch)"
                        @keydown.esc.prevent="editingBatchId = null"
                      />
                      <button
                        type="button"
                        class="inventory-icon-btn"
                        title="Valider le nom"
                        @mousedown.prevent="saveBatchLabel(batch)"
                      >
                        <Check :size="14" />
                      </button>
                    </div>
                    <div v-else class="inventory-item-title-row">
                      <span class="inventory-item-title">{{ batch.label }}</span>
                      <button
                        type="button"
                        class="inventory-icon-btn"
                        title="Renommer"
                        @click.stop="startEditingBatchLabel(batch)"
                      >
                        <PenIcon :size="13" />
                      </button>
                    </div>
                    <div class="inventory-item-meta">
                      <span class="inventory-status-pill inventory-status-pill--ephemeral">
                        <Clock :size="11" />
                        {{
                          batch.remainingHours != null
                            ? `${batch.remainingHours}h`
                            : "Éphémère"
                        }}
                      </span>
                      <span
                        v-if="showAllGroupsInventory && batch.classNames.length"
                        class="inventory-badge"
                        >{{ batch.classNames.join(", ") }}</span
                      >
                      <span>{{ batch.teams.length }} éq.</span>
                      <span v-if="batch.dateLabel">· {{ batch.dateLabel }}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="inventory-delete-btn"
                    :disabled="inventoryBusyId === batch.id"
                    title="Détruire cette composition d'équipes"
                    @click.stop="destroyInventoryBatch(batch)"
                  >
                    <X :size="16" :stroke-width="2.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Error Message -->
        <p v-if="error" class="error">{{ error }}</p>

        <!-- Action Buttons -->
        <div class="actions">
          <button
            class="reshuffle-btn"
            :disabled="generatedTeams.length === 0"
            @click="reshuffleTeams"
            title="Mélanger les équipes"
          >
            <Shuffle :size="20" />
          </button>
          <button
            class="apply-btn"
            :disabled="saving || generatedTeams.length === 0"
            @click="applyTeams"
          >
            {{ saving ? "Enregistrement..." : "Appliquer" }}
          </button>
        </div>
      </div>

      <!-- Right Column: Teams Preview (2/3) -->
      <div
        class="teams-column"
        :class="{ 'drag-over': isDraggingOverUnassigned }"
      >
        <!-- Empty State -->
        <div v-if="students.length === 0 && generatedTeams.length === 0" class="empty-state">
          <p>
            Aucun élève disponible. Ajoutez des élèves à une classe d'abord.
          </p>
        </div>

        <template v-else>
          <!-- Clean "Sans équipe" tray for released / unassigned students -->
          <div
            v-if="unassignedStudents.length > 0 || dragState"
            class="unassigned-tray"
            :class="{ 'unassigned-tray--active': isDraggingOverUnassigned }"
            data-unassigned-tray
          >
            <div class="unassigned-tray-header">
              <span>Sans équipe ({{ unassignedStudents.length }})</span>
              <small v-if="dragState"
                >Relâcher ici pour retirer d'une équipe</small
              >
            </div>
            <div class="unassigned-tray-list">
              <div
                v-for="student in getSortedTeamStudents(unassignedStudents)"
                :key="`unassigned-${student.id}`"
                class="student-pill unassigned-pill"
                :class="{ 'is-dragging': dragState?.student?.id === student.id }"
                @pointerdown="onDragStart($event, student, -1)"
              >
                {{ formatStudentName(student) }}
              </div>
            </div>
          </div>

          <!-- Teams Grid + Hotzone "+" -->
          <div class="teams-grid">
            <div
              v-for="(team, teamIndex) in generatedTeams"
              :key="team.id"
              class="team-card"
              :class="{ 'team-card--drop-target': hoveredTeamIndex === teamIndex }"
              :data-team-index="teamIndex"
            >
              <div
                class="team-header"
                :style="{ backgroundColor: getTeamColor(teamIndex) }"
              >
                <div class="color-picker-anchor">
                  <!-- Color picker circle -->
                  <button
                    type="button"
                    class="color-picker-circle"
                    :style="{ backgroundColor: getTeamColor(teamIndex) }"
                    @click="toggleColorPicker(teamIndex)"
                    :aria-label="`${team.students.length} élèves. Changer la couleur`"
                    :aria-expanded="showColorPicker === teamIndex"
                    title="Changer la couleur"
                  >
                    {{ team.students.length }}
                  </button>
                  <!-- Color picker dropdown -->
                  <div
                    v-if="showColorPicker === teamIndex"
                    class="color-picker-dropdown"
                  >
                    <div
                      v-for="(color, colorIndex) in teamColors"
                      :key="colorIndex"
                      class="color-option"
                      :style="{ backgroundColor: color }"
                      @click="selectTeamColor(teamIndex, color)"
                    ></div>
                  </div>
                </div>
                <input
                  v-model="team.name"
                  @input="updateTeamName(teamIndex, team.name)"
                  class="team-name-input"
                  placeholder="Nom de l'équipe"
                />
                <button
                  type="button"
                  class="team-destroy-btn"
                  title="Détruire cette équipe et relâcher ses élèves"
                  aria-label="Détruire cette équipe et relâcher ses élèves"
                  @click="destroyTeam(teamIndex)"
                >
                  <X :size="18" :stroke-width="2.5" />
                </button>
              </div>

              <div class="team-students">
                <div
                  v-for="student in getSortedTeamStudents(team.students)"
                  :key="student.id"
                  class="student-pill"
                  :class="{
                    'is-dragging': dragState?.student?.id === student.id,
                  }"
                  :style="getTeamPillStyle(teamIndex)"
                  @pointerdown="onDragStart($event, student, teamIndex)"
                >
                  {{ formatStudentName(student) }}
                </div>
              </div>
            </div>

            <!-- "+" Hotzone: drag a student here (or click) to create a new team without redistributing -->
            <button
              type="button"
              class="team-add-hotzone"
              :class="{ 'team-add-hotzone--active': isDraggingOverAddHotzone }"
              data-add-team-hotzone
              title="Glisser un élève ici (ou cliquer) pour créer une nouvelle équipe"
              @click="createNewTeamWithStudent(null)"
            >
              <Plus :size="28" :stroke-width="2.5" />
              <span>{{
                dragState ? "Créer une nouvelle équipe" : "Nouvelle équipe"
              }}</span>
            </button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.team-setup-container {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

/* 2-Column Layout */
.team-setup-layout {
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: 1.5rem;
  height: 100%;
  overflow: hidden;
}

/* Left Column: Settings */
.settings-column {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1rem;
  border: 2px solid rgba(167, 165, 164, 0.4);

  border-radius: 16px;
  overflow-y: auto;
}

.setting-group {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.setting-label {
  /* font-size: 0.85rem; */
  font-weight: 700;
  color: var(--text-light);
  /* opacity: 0.7; */
  /* text-transform: uppercase; */
  letter-spacing: 0.05em;
}

.radio-group {
  display: flex;
  width: 100%;

  /* flex-direction: column; */
  gap: 0.5rem;
}

/* Sub-options for gender grouping */
.sub-options {
  margin-top: 0.75rem;
  padding-left: 1rem;
  border-left: 2px solid rgba(255, 200, 80, 0.2);
}

.sub-option-label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-light);
  opacity: 0.6;
  margin-bottom: 0.5rem;
  display: block;
}

.radio-group--small {
  gap: 0.4rem;
}

.radio-option--small {
  padding: 6px 10px;
  font-size: 0.9rem;
}

.radio-option {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-light);
  opacity: 0.7;
  cursor: pointer;
  padding: 8px 12px;
  border-radius: 999px;
  border: 2px solid rgba(255, 255, 255, 0.2);
  transition: all 0.15s;
}

.radio-option input[type="radio"] {
  display: none;
}

.radio-option:has(input:checked) {
  opacity: 1;
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.5);
}

.number-input {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.5rem;
}

.number-input label {
  color: var(--text-light);
  font-size: 0.9rem;
  font-weight: 600;
  opacity: 0.8;
}

.custom-number-input {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.number-btn {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: white;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s;
  font-family: "Nunito", sans-serif;
  font-weight: 800;
}

.number-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.number-input-field {
  width: 80px;
  padding: 0.5rem 0.75rem;
  border-radius: 999px;
  border: 1.5px solid rgba(255, 200, 80, 0.2);
  background: rgba(20, 10, 2, 0.6);
  color: var(--text-light);
  font-size: 1rem;
  font-family: inherit;
  outline: none;
  transition: all 0.2s;
  text-align: center;
  /* -moz-appearance: textfield; */
}

.number-input-field::-webkit-outer-spin-button,
.number-input-field::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.number-input input:focus {
  border-color: #e8a820;
  background: rgba(30, 16, 3, 0.7);
}

.error {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
  padding: 0.75rem;
  border-radius: 8px;
  font-size: 0.9rem;
  margin: 0;
}

.actions {
  display: flex;
  gap: 0.75rem;
  margin-top: auto;
}

.reshuffle-btn {
  width: 48px;
  height: 48px;
  padding: 0;
  border-radius: 999px;
  border: 1.5px solid rgba(255, 200, 80, 0.25);
  background: transparent;
  color: var(--text-light);
  opacity: 0.7;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: inherit;
}

.reshuffle-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.apply-btn {
  flex: 1;
  padding: 0.75rem;
  border-radius: 999px;
  font-size: 1rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  font-family: inherit;
  background: var(--student-bg);
  border: none;
  color: var(--text-light);
}

.apply-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Right Column: Teams */
.teams-column {
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  /* padding: 1rem; */
  transition:
    background-color 0.2s,
    border-color 0.2s;
  border-radius: 16px;
  position: relative;
}

.teams-column.drag-over {
  background-color: rgba(255, 200, 80, 0.1);
}

.empty-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  text-align: center;
  color: var(--text-light);
  opacity: 0.6;
  font-style: italic;
  font-size: 1.1rem;
}

.teams-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 0.5rem;
  align-content: start;
}

.team-card {
  background: var(--surface-muted);
  border-radius: 16px;
  padding: 0;
  transition: background-color 0.2s;
}

.team-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
  padding: 1rem;
  border-radius: 16px 16px 0 0;
  gap: 0.5rem;
  position: relative;
}
.color-picker-anchor {
  position: relative;
  flex-shrink: 0;
}
.color-picker-circle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  color: #ffffff;
  font: inherit;
  font-weight: 700;
  border-radius: 50%;
  cursor: pointer;
  flex-shrink: 0;
  outline: 3px solid rgba(255, 255, 255, 0.9);
  outline-offset: 3px;
  /* box-shadow: 0 0 3px 4px rgba(241, 241, 241, 0.2); */
}

.color-picker-dropdown {
  position: absolute;
  top: calc(100% + 10px);
  left: 0;
  right: auto;
  background: rgba(20, 10, 2, 0.95);
  border: 1.5px solid rgba(255, 200, 80, 0.3);
  border-radius: 12px;
  padding: 0.5rem;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 0.5rem;
  z-index: 100;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
}

.color-option {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  cursor: pointer;
  border: 2px solid rgba(255, 255, 255, 0.2);
}

.team-name-input {
  flex: 1;
  min-width: 0;
  width: 0;
  padding: 0.5rem 0.75rem;
  border-radius: 999px;
  border: 1.5px solid rgba(255, 200, 80, 0.2);
  background: rgba(20, 10, 2, 0.6);
  color: var(--text-light);
  font-size: 1rem;
  font-weight: 600;
  font-family: inherit;
  outline: none;
  transition: all 0.2s;
}

.team-name-input:focus {
  border-color: #e8a820;
  background: rgba(30, 16, 3, 0.7);
}

.team-count {
  font-size: 1rem;
  color: var(--text-light);
  opacity: 0.6;
  white-space: nowrap;
  font-weight: 600;
  margin: 0 0.5rem;
}

.team-students {
  padding: 0 1rem 1rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-height: 60px;
  align-content: flex-start;
}

/* Unassigned students ("Sans équipe" bandeau) */
.unassigned-tray {
  background: var(--surface-muted);
  border: 2px dashed var(--border-color);
  border-radius: 16px;
  padding: 0.75rem 1rem;
  margin-bottom: 0.65rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  transition:
    border-color 0.15s,
    background-color 0.15s;
}

.unassigned-tray--active {
  border-color: var(--class-accent);
  background: color-mix(in srgb, var(--class-accent) 14%, var(--surface-muted));
}

.unassigned-tray-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.88rem;
  font-weight: 700;
  color: var(--text-light);
}

.unassigned-tray-header small {
  font-weight: 600;
  color: var(--text-muted);
}

.unassigned-tray-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-height: 36px;
  align-items: center;
}

/* Team card drop highlight & destroy X button */
.team-card--drop-target {
  outline: 2px solid var(--class-accent);
  outline-offset: -2px;
}

.team-destroy-btn {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.32);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

/* "+" Hotzone card in teams grid */
.team-add-hotzone {
  min-height: 136px;
  border-radius: 16px;
  border: 2px dashed var(--border-color);
  background: color-mix(in srgb, var(--surface-muted) 55%, transparent);
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  padding: 1rem;
  font-size: 0.95rem;
  font-weight: 700;
  cursor: pointer;
  transition:
    border-color 0.15s,
    background-color 0.15s,
    color 0.15s,
    transform 0.15s;
}

.team-add-hotzone--active {
  border-color: var(--class-accent);
  border-style: solid;
  background: color-mix(in srgb, var(--class-accent) 22%, var(--surface-muted));
  color: var(--text-light);
  transform: scale(1.02);
}

/* Inventory section in left column */
.inventory-section {
  flex: 1 1 auto;
  min-height: 0;
}

.inventory-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.inventory-header-actions {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.inventory-filter-btn,
.inventory-new-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.3rem 0.65rem;
  border-radius: 999px;
  border: 1px solid var(--border-color);
  background: var(--surface-muted);
  color: var(--text-light);
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
}

.inventory-filter-btn.active,
.inventory-new-btn.active {
  background: var(--class-accent);
  border-color: var(--class-accent);
  color: #ffffff;
}

.inventory-empty {
  font-size: 0.85rem;
  color: var(--text-muted);
  padding: 0.5rem 0;
  line-height: 1.35;
}

.inventory-groups {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  max-height: 290px;
  overflow-y: auto;
  padding-right: 2px;
}

.inventory-subgroup {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.inventory-subgroup-label {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}

.inventory-subgroup-label--pinned {
  color: var(--text-light);
}

.inventory-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.inventory-item {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.5rem 0.6rem;
  border-radius: 12px;
  background: var(--surface-muted);
  border: 1.5px solid transparent;
  cursor: pointer;
}

.inventory-item--pinned {
  border-left: 4px solid #ffffff;
}

.inventory-item--ephemeral {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--border-color) 65%, transparent);
  background: color-mix(in srgb, var(--surface-muted) 72%, transparent);
}

.inventory-item--selected {
  border-style: solid;
  border-color: var(--class-accent);
  background: color-mix(in srgb, var(--class-accent) 16%, var(--surface-muted));
}

.inventory-pin-btn,
.inventory-delete-btn,
.inventory-icon-btn {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}

.inventory-pin-btn {
  border: 1.5px dashed color-mix(in srgb, var(--border-color) 75%, transparent);
  opacity: 0.65;
  transform: rotate(35deg);
  transition:
    transform 0.15s ease,
    background-color 0.15s ease,
    color 0.15s ease,
    opacity 0.15s ease;
}

.inventory-pin-btn.pinned {
  border: 2px solid #ffffff;
  background: #ffffff;
  color: #0f172a;
  opacity: 1;
  transform: rotate(0deg);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.32);
}

.inventory-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.22rem;
  padding: 0.08rem 0.45rem;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 700;
}

.inventory-status-pill--pinned {
  background: #ffffff;
  color: #0f172a;
}

.inventory-status-pill--ephemeral {
  background: color-mix(in srgb, var(--text-muted) 18%, transparent);
  color: var(--text-muted);
}

.inventory-item-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.inventory-item-title-row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
}

.inventory-item-title {
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--text-light);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.inventory-item-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
  font-size: 0.75rem;
  color: var(--text-muted);
}

.inventory-badge {
  padding: 0.05rem 0.4rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-light) 12%, transparent);
  color: var(--text-light);
  font-weight: 700;
}

.inventory-tag--pinned {
  color: var(--class-accent);
  font-weight: 700;
}

.inventory-tag--ephemeral {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
}

.inventory-rename-row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.inventory-rename-input {
  flex: 1;
  min-width: 0;
  padding: 0.3rem 0.6rem !important;
  font-size: 0.88rem !important;
}

/* Dragging state */
.student-pill.is-dragging,
.unassigned-student-pill.is-dragging {
  opacity: 0.3;
  cursor: grabbing;
}

/* Drag ghost element */
.drag-ghost {
  background: rgb(69, 123, 157);
  border-radius: 999px;
  padding: 8px 18px;
  color: var(--text-light);
  font-weight: 700;
  font-size: 1.1rem;
  font-family: inherit;
  white-space: nowrap;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
  pointer-events: none;
}
/* Match the class selection color for all draggable student names. */
.student-pill,
.unassigned-student-pill,
.drag-ghost {
  background: var(--class-accent);
  color: #ffffff;
}
/* Safari must know a pill is draggable before the touch gesture begins. */
.student-pill,
.unassigned-student-pill {
  touch-action: none;
  -webkit-touch-callout: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-user-drag: none;
}
</style>
