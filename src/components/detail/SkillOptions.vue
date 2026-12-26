<script setup>
import { ref, computed, onMounted } from "vue";
import { ChevronLeft, ChevronRight, Minus, Plus } from "@lucide/vue";
import { supabase } from "../../supabase";
import { mutate, duplicateRecord } from "../../lib/data";
import ScalePreview from "../ScalePreview.vue";
import { gradeScale } from "../../lib/domain";
import {
  CATEGORY_MODE_COMBINED,
  CATEGORY_MODE_SEPARATE,
  isCategoryCombined,
} from "../../lib/reportGrades";
const props = defineProps({ id: String, section: { type: String, default: "scale" } });
const emit = defineEmits(["changed", "duplicated"]);
const skill = ref(null),
  modifiers = ref(true),
  categories = ref("Respect\nEsprit sportif\nEffort"),
  categoryCombineAvg = ref(false),
  error = ref(""),
  busy = ref(true),
  hasHistory = ref(false);
const letterMin = ref("D"), letterMax = ref("A"), letterStep = ref(1);
const letterGrades = computed(() => {
  const letters = Array.from("ABCDE").reverse();
  return modifiers.value
    ? letters.flatMap((letter) => [letter + "-", letter, letter + "+"])
    : letters;
});
const letterScale = computed(() => {
  const grades = letterGrades.value;
  const from = Math.max(0, grades.indexOf(letterMin.value));
  const to = grades.indexOf(letterMax.value);
  if (grades.indexOf(letterMin.value) < 0 || to <= from || !Number.isInteger(letterStep.value) || letterStep.value < 1 || letterStep.value > to - from) return [];
  return grades.slice(from, to + 1).filter((_, index) => index % letterStep.value === 0);
});
const categoryLabels = computed(() => [...new Set(categories.value.split("\n").map((label) => label.trim()).filter(Boolean))]);
function shiftLetter(bound, delta) {
  const grades = letterGrades.value;
  const current = bound === "min" ? letterMin.value : letterMax.value;
  const index = grades.indexOf(current) + delta;
  if (index < 0 || index >= grades.length) return;
  if (bound === "min") {
    if (index >= grades.indexOf(letterMax.value)) return;
    letterMin.value = grades[index];
  } else {
    if (index <= grades.indexOf(letterMin.value)) return;
    letterMax.value = grades[index];
  }
  saveLetterInputs();
}
function saveLetterInputs() {
  letterMin.value = String(letterMin.value).trim().toUpperCase();
  letterMax.value = String(letterMax.value).trim().toUpperCase();
  if (!letterScale.value.length) {
    error.value = "Choisissez des cotes Min / Max valides et un pas entier compris entre les deux.";
    return;
  }
  save(true);
}
function shiftLetterStep(delta) {
  const next = letterStep.value + delta;
  const distance = letterGrades.value.indexOf(letterMax.value) - letterGrades.value.indexOf(letterMin.value);
  if (next < 1 || next > distance) return;
  letterStep.value = next;
  saveLetterInputs();
}
function changeModifiers() {
  letterStep.value = 1;
  letterMin.value = letterGrades.value[0];
  letterMax.value = letterGrades.value.at(-1);
  save(true);
}
onMounted(async () => {
  try {
    skill.value = await mutate(
      supabase.from("tu_skills").select("*").eq("id", props.id).single(),
    );
    modifiers.value = skill.value.scale?.some((label) => /[+-]/.test(label)) || false;
    if (skill.value.grading_mode === "letter") {
      letterMin.value = skill.value.scale?.[0] || "D";
      letterMax.value = skill.value.scale?.at(-1) || "A";
      if (skill.value.scale?.length > 1) {
        letterStep.value = Math.max(1, letterGrades.value.indexOf(skill.value.scale[1]) - letterGrades.value.indexOf(skill.value.scale[0]));
      }
    }
    if (skill.value.grading_mode === "category") {
      categories.value = skill.value.scale.join("\n");
      categoryCombineAvg.value = isCategoryCombined(skill.value);
    }
    if (skill.value.grading_mode === "rubric")
      categories.value = skill.value.criteria.join("\n");
    const events = await mutate(
      supabase
        .from("tu_session_events")
        .select("id")
        .eq("skill_id", props.id)
        .neq("level", "abs")
        .limit(1),
    );
    hasHistory.value = events.length > 0;
  } catch (e) {
    error.value = e.message;
    hasHistory.value = true;
  } finally {
    busy.value = false;
  }
});
function stepMaxObservations(delta) {
  if (!skill.value) return;
  const current = Number(skill.value.max_observations) || 0;
  const next = Math.max(0, current + delta);
  skill.value.max_observations = next > 0 ? next : null;
  save();
}

function onMaxObservationsInputChange() {
  if (!skill.value) return;
  const parsed = Number(skill.value.max_observations);
  skill.value.max_observations =
    Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  save();
}

function setCategoryCombine(combined) {
  if (!skill.value || skill.value.grading_mode !== "category") return;
  categoryCombineAvg.value = combined;
  save(false);
}

async function save(changeScale = false) {
  busy.value = true;
  error.value = "";
  try {
    const parsedMax = Number(skill.value.max_observations);
    const normalizedMax =
      Number.isFinite(parsedMax) && parsedMax > 0
        ? Math.floor(parsedMax)
        : null;
    skill.value.max_observations = normalizedMax;
    const values = {
      grading_mode: skill.value.grading_mode,
      max_observations: normalizedMax,
    };
    if (values.grading_mode === "category") {
      values.criteria = [
        categoryCombineAvg.value
          ? CATEGORY_MODE_COMBINED
          : CATEGORY_MODE_SEPARATE,
      ];
    }
    if (changeScale) {
      if (values.grading_mode === "letter")
        values.scale = [...letterScale.value];
      else if (values.grading_mode === "rubric") {
        values.criteria = [
          ...new Set(
            categories.value
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ];
        values.scale = ["-3", "-2", "-1", "0", "1", "2", "3"];
        if (!values.criteria.length)
          throw new Error("Ajoutez au moins un critère.");
      } else if (values.grading_mode === "category")
        values.scale = [
          ...new Set(
            categories.value
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ];
      else values.scale = ["1", "2", "3", "4", "5"];
      if (!values.scale.length)
        throw new Error("Ajoutez au moins une catégorie.");
    }
    await mutate(supabase.from("tu_skills").update(values).eq("id", props.id));
    Object.assign(skill.value, values);
    emit("changed");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function duplicate() {
  busy.value = true;
  try {
    const id = await duplicateRecord("skill", props.id);
    emit("changed");
    emit("duplicated", id);
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
defineExpose({ duplicate, busy });
</script>
<template>
  <fieldset v-if="skill" class="feature-fields skill-options" :disabled="busy">
    <legend class="skill-options-legend">{{ section === 'info' ? 'Informations' : 'Notation' }}</legend>
    <div v-show="section === 'scale'" id="skill-panel-scale" role="tabpanel" aria-labelledby="skill-tab-scale" class="skill-options-panel">
    <label
      >Type<PopupSelect
        v-model="skill.grading_mode"
        :disabled="hasHistory"
        @change="save(true)"
      >
        <option value="numeric">Chiffres</option>
        <option value="letter">Cotes</option>
        <option value="category">Observations / comportement</option>
      </PopupSelect></label
    >
    <small v-if="hasHistory"
      >Pour changer de type après des observations, dupliquez cette
      habileté.</small
    >
    <template v-if="skill.grading_mode === 'letter'"
      ><label
        ><input
          type="checkbox"
          v-model="modifiers"
          :disabled="hasHistory"
          @change="changeModifiers"
        />
        Cotes avec + et −</label
      >
      <ScalePreview :levels="letterScale" />
      <div class="letter-bounds">
        <div v-for="bound in ['min', 'max']" :key="bound" class="letter-bound">
          <span>{{ bound === 'min' ? 'Min' : 'Max' }}</span>
          <div class="letter-bound-controls">
            <button type="button" :aria-label="`Diminuer ${bound}`"
              :disabled="bound === 'min' ? letterGrades.indexOf(letterMin) <= 0 : letterGrades.indexOf(letterMax) <= letterGrades.indexOf(letterMin) + 1"
              @click="shiftLetter(bound, -1)"><ChevronLeft :size="20" /></button>
                        <input v-if="bound === 'min'" v-model="letterMin" aria-label="Cote minimum" @change="saveLetterInputs" />
            <input v-else v-model="letterMax" aria-label="Cote maximum" @change="saveLetterInputs" />
            <button type="button" :aria-label="`Augmenter ${bound}`"
              :disabled="bound === 'max' ? letterGrades.indexOf(letterMax) >= letterGrades.length - 1 : letterGrades.indexOf(letterMin) >= letterGrades.indexOf(letterMax) - 1"
              @click="shiftLetter(bound, 1)"><ChevronRight :size="20" /></button>
          </div>
        </div>
        <div class="letter-bound">
          <span>Pas</span>
          <div class="letter-bound-controls">
            <button type="button" aria-label="Diminuer le pas" :disabled="letterStep <= 1" @click="shiftLetterStep(-1)"><ChevronLeft :size="20" /></button>
            <input v-model.number="letterStep" type="number" min="1" :max="letterGrades.indexOf(letterMax) - letterGrades.indexOf(letterMin)" step="1" aria-label="Pas des cotes" @change="saveLetterInputs" />
            <button type="button" aria-label="Augmenter le pas" :disabled="letterStep >= letterGrades.indexOf(letterMax) - letterGrades.indexOf(letterMin)" @click="shiftLetterStep(1)"><ChevronRight :size="20" /></button>
          </div>
        </div>
      </div>
      </template>
    <ScalePreview v-if="skill.grading_mode === 'category'" :levels="categoryLabels" />
    <ScalePreview v-if="skill.grading_mode === 'rubric'" :levels="['-3', '-2', '-1', '0', '1', '2', '3']" :criteria="categoryLabels" />
    <label v-if="['category', 'rubric'].includes(skill.grading_mode)" class="category-editor"
      >Critères / catégories (un par ligne)<textarea
        v-model="categories"
        @change="save(true)"
      ></textarea>
    </label>
    <div v-if="skill.grading_mode === 'category'" class="category-avg-mode">
      <span>Moyenne dans Stats</span>
      <div class="category-avg-buttons" role="group" aria-label="Moyenne dans Stats">
        <button
          type="button"
          class="category-avg-btn"
          :aria-pressed="!categoryCombineAvg"
          @click="setCategoryCombine(false)"
        >
          Séparée par observation
        </button>
        <button
          type="button"
          class="category-avg-btn"
          :aria-pressed="categoryCombineAvg"
          @click="setCategoryCombine(true)"
        >
          Combinée
        </button>
      </div>
    </div>
    <slot name="scale" :skill="skill" />
    </div>
    <div v-show="section === 'info'" id="skill-panel-info" role="tabpanel" aria-labelledby="skill-tab-info" class="skill-options-panel">
    <slot name="info" />
    <div class="max-obs-field">
      <label for="skill-max-observations">Maximum de traces par élève</label>
      <div class="max-obs-controls">
        <button
          type="button"
          class="max-obs-btn"
          aria-label="Diminuer le maximum de traces (0 = illimité)"
          :disabled="!skill.max_observations || skill.max_observations <= 0"
          @click="stepMaxObservations(-1)"
        >
          <Minus :size="18" :stroke-width="2.5" />
        </button>
        <input
          id="skill-max-observations"
          type="number"
          min="0"
          step="1"
          v-model.number="skill.max_observations"
          placeholder="Illimité"
          @change="onMaxObservationsInputChange"
        />
        <button
          type="button"
          class="max-obs-btn"
          aria-label="Augmenter le maximum de traces"
          @click="stepMaxObservations(1)"
        >
          <Plus :size="18" :stroke-width="2.5" />
        </button>
      </div>
    </div>
    <small
      >Le maximum s’applique à tout l’historique de cette habileté. Une absence
      ne compte pas.</small
    >
    
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
  </fieldset>
</template>

<style scoped>
.skill-options { flex: 1; min-height: 0; margin-bottom: 0; }
.skill-options-panel { flex: 1; min-height: 0; overflow-y: auto; }
.skill-options-panel > :not(.category-editor) { flex-shrink: 0; }
.skill-options-panel > .category-editor {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  flex: 1 0 160px;
  min-height: 160px;
}
.category-editor textarea {
  flex: 1;
  width: 100%;
  min-height: 120px;
  resize: vertical;
}
.letter-bounds { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.4rem; }
.letter-bound { min-width: 0; }
.letter-bound > span { font-size: 0.85rem; color: var(--text-muted); }
.letter-bound-controls { display: flex; align-items: center; justify-content: space-between; gap: 0; }
.letter-bound-controls button { flex: 0 0 22px; width: 22px; min-width: 22px; height: 38px; padding: 0; border: 0; background: transparent; }
.letter-bound-controls input { width: 100%; min-width: 0; text-align: center; font-size: 1rem; padding: 0.5rem 0 !important; }
.skill-options-legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.skill-options-panel { display: flex; flex-direction: column; gap: 0.65rem; min-width: 0; }
.max-obs-field { display: flex; flex-direction: column; gap: 0.4rem; }
.max-obs-controls { display: flex; align-items: center; gap: 0.45rem; }
.max-obs-controls input {
  flex: 1;
  text-align: center;
  appearance: textfield;
  -moz-appearance: textfield;
}
.max-obs-controls input::-webkit-outer-spin-button,
.max-obs-controls input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.max-obs-btn {
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  min-height: 40px;
  padding: 0 !important;
  border-radius: 50% !important;
  border: 1px solid var(--border-color) !important;
  background: var(--surface-muted) !important;
  color: var(--text-light) !important;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.category-avg-mode {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.category-avg-mode > span {
  font-size: 0.9rem;
  color: var(--text-light);
}
.category-avg-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.category-avg-btn {
  flex: 1 1 auto;
  border: none !important;
  border-radius: 24px !important;
  padding: 0.6rem 0.9rem !important;
  background: var(--surface-muted) !important;
  color: var(--text-light) !important;
  font-weight: 600;
}
.category-avg-btn[aria-pressed="true"] {
  background: var(--class-accent, #5599e0) !important;
  color: #ffffff !important;
}
</style>