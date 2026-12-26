<script setup>
import { computed } from "vue";
import { Star, Check } from "@lucide/vue";
import {
  isBonusStarEvent,
  categoryEventSign,
  categoryBreakdown,
  categorySummary,
  reportPercentage,
  gradeTone,
} from "../lib/reportGrades.js";

const MAX_VISIBLE_TRACES = 8;

const props = defineProps({
  events: { type: Array, required: true },
  skill: { type: Object, default: null },
  formatEvent: { type: Function, default: null },
  averageLabel: { type: [String, Number], default: null },
  isCategory: { type: Boolean, default: false },
  categorySplit: { type: Boolean, default: false },
});

const visibleEvents = computed(() => props.events.slice(-MAX_VISIBLE_TRACES));
const chipCols = computed(() =>
  Math.min(4, Math.max(1, visibleEvents.value.length)),
);
const truncatedTitle = computed(() =>
  props.events.length > MAX_VISIBLE_TRACES
    ? `${props.events.length} traces au total (${MAX_VISIBLE_TRACES} plus récentes affichées)`
    : "",
);

const catSummary = computed(() => categorySummary(props.events, "original"));
const catGroups = computed(() =>
  categoryBreakdown(props.events).slice(0, MAX_VISIBLE_TRACES),
);

const average = computed(() => {
  if (props.averageLabel != null) return props.averageLabel;
  if (props.isCategory) return catSummary.value.label;
  const marks = props.events
    .map((event) => Number.parseFloat(event.level))
    .filter(Number.isFinite);
  if (!marks.length) return "—";
  const value = marks.reduce((sum, mark) => sum + mark, 0) / marks.length;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
});

const avgTone = computed(() => {
  if (props.isCategory) {
    if (catSummary.value.total === 0) return "";
    if (catSummary.value.net > 0) return "pos";
    if (catSummary.value.net < 0) return "neg";
    return "mid";
  }
  const percents = props.events
    .filter((e) => e && e.level !== "abs")
    .map((e) => reportPercentage(e, props.skill))
    .filter((v) => v != null && Number.isFinite(v));
  if (!percents.length) return "";
  const avgPct = percents.reduce((sum, v) => sum + v, 0) / percents.length;
  return gradeTone(avgPct);
});

const avgToneClass = computed(() =>
  avgTone.value ? `evaluation-average--${avgTone.value}` : "",
);

function eventChipClass(event, idx) {
  const isLatest = idx === visibleEvents.value.length - 1;
  const classes = ["mark-chip"];
  if (isLatest) classes.push("mark-chip--latest");
  if (event?.level === "abs") {
    classes.push("mark-chip--abs");
    return classes;
  }
  if (props.isCategory) {
    const sign = categoryEventSign(event);
    if (sign === 1) classes.push("mark-chip--pos");
    else if (sign === -1) classes.push("mark-chip--neg");
    else classes.push("mark-chip--neutral");
    return classes;
  }
  if (isBonusStarEvent(event)) {
    classes.push("mark-chip--star");
    return classes;
  }
  const tone = gradeTone(reportPercentage(event, props.skill));
  if (tone) classes.push(`mark-chip--${tone}`);
  return classes;
}

const displayMark = (event) =>
  props.formatEvent && event
    ? props.formatEvent(event)
    : event?.level === "abs"
      ? "ABS"
      : event?.level;
</script>

<template>
  <div class="evaluation-marks-wrap">
    <div class="evaluation-marks" :title="truncatedTitle || undefined">
    <div
      v-if="isCategory && !categorySplit"
      class="category-breakdown"
      aria-label="Résumé par observation"
    >
      <span
        v-for="group in catGroups"
        :key="group.name"
        class="category-summary-chip"
      >
        <span class="category-summary-name">{{ group.name }}</span>
        <span v-if="group.positives > 0" class="category-summary-pos">+{{ group.positives }}</span>
        <span v-if="group.negatives > 0" class="category-summary-neg">−{{ group.negatives }}</span>
      </span>
    </div>
    <div
      v-else
      class="mark-chips"
      :style="{ '--chip-cols': chipCols }"
      aria-label="Traces d'évaluation"
    >
      <template v-for="(event, idx) in visibleEvents" :key="event.id || idx">
        <span
          v-if="event.level === 'abs'"
          :class="eventChipClass(event, idx)"
        >
          ABS
        </span>
        <template v-else-if="isCategory && categorySplit">
          <span
            v-if="categoryEventSign(event) === 1"
            :class="eventChipClass(event, idx)"
            title="Positif (+)"
          >
            +
          </span>
          <span
            v-else-if="categoryEventSign(event) === -1"
            :class="eventChipClass(event, idx)"
            title="Négatif (−)"
          >
            −
          </span>
          <span
            v-else
            :class="eventChipClass(event, idx)"
            :title="displayMark(event)"
            aria-label="Observation"
          >
            <Check :size="13" aria-hidden="true" />
          </span>
        </template>
        <span
          v-else
          :class="eventChipClass(event, idx)"
          :aria-label="
            idx === visibleEvents.length - 1
              ? 'Dernière évaluation'
              : 'Évaluation précédente'
          "
        >
          <span>{{ displayMark(event) }}</span>
          <Star
            v-if="isBonusStarEvent(event)"
            :size="12"
            fill="currentColor"
            class="evaluation-star-icon"
            aria-label="Étoile"
          />
        </span>
      </template>
    </div>
    <span
      class="evaluation-average"
      :class="avgToneClass"
      :aria-label="`Moyenne : ${average}`"
      :title="
        truncatedTitle
          ? `Moyenne calculée sur les ${events.length} traces (absences exclues)`
          : 'Moyenne des notes (absences exclues)'
      "
    >
      <span class="evaluation-average-label">Moy.</span>
      <span>{{ average }}</span>
    </span>
    </div>
  </div>
</template>

<style scoped>
.evaluation-marks-wrap {
  container-type: inline-size;
  width: 100%;
  min-width: 0;
}
.evaluation-marks {
  --mark-height: 2rem;
  display: flex;
  flex-direction: column;
  flex-wrap: nowrap;
  min-width: 0;
  width: 100%;
  max-width: 100%;
  height: auto;
  min-height: var(--mark-height);
  align-items: center;
  justify-content: center;
  gap: 3px;
  overflow: hidden;
  color: var(--text-light);
  font-variant-numeric: tabular-nums;
}
.mark-chips {
  display: grid;
  grid-template-columns: repeat(var(--chip-cols, 1), minmax(22px, max-content));
  justify-content: center;
  align-items: center;
  gap: 3px;
  min-width: 0;
  max-width: 100%;
}
.mark-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.15rem;
  min-width: 22px;
  height: 21px;
  padding: 0 0.2rem;
  border-radius: 5px;
  border: 1px solid var(--border-color);
  background: var(--surface);
  color: var(--text-light);
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  box-sizing: border-box;
}
@container (min-width: 210px) {
  .evaluation-marks {
    flex-direction: row;
    gap: 0.35rem;
  }
}
.mark-chip--latest {
  border-width: 2px;
  font-weight: 800;
}
.mark-chip--pos {
  border-color: color-mix(in srgb, #2ea043 65%, var(--border-color));
  background: color-mix(in srgb, #2ea043 20%, var(--surface));
  color: color-mix(in srgb, #2ea043 80%, var(--text-light));
}
.mark-chip--mid {
  border-color: color-mix(in srgb, #d29922 65%, var(--border-color));
  background: color-mix(in srgb, #d29922 20%, var(--surface));
  color: color-mix(in srgb, #d29922 80%, var(--text-light));
}
.mark-chip--neg {
  border-color: color-mix(in srgb, var(--danger) 65%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 20%, var(--surface));
  color: var(--danger);
}
.mark-chip--star {
  border-color: var(--bonus-star-color, #f2cc60);
  background: color-mix(in srgb, var(--bonus-star-color, #f2cc60) 18%, var(--surface));
  color: var(--bonus-star-color, #f2cc60);
}
.mark-chip--abs {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border-color));
  font-size: 0.65rem;
  font-style: italic;
}
.mark-chip--neutral {
  border-color: var(--border-color);
  background: var(--surface-muted);
  color: var(--text-muted);
}
.category-breakdown {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 0.28rem;
  min-width: 0;
}
.category-summary-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  padding: 0.16rem 0.42rem;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--surface-muted) 65%, var(--surface));
  font-size: 0.78rem;
  line-height: 1.15;
  max-width: 100%;
}
.category-summary-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.category-summary-pos {
  color: color-mix(in srgb, #2ea043 80%, var(--text-light));
  font-weight: 700;
}
.category-summary-neg {
  color: var(--danger);
  font-weight: 700;
}
.evaluation-star-icon {
  color: var(--bonus-star-color, #f2cc60);
  flex-shrink: 0;
}
.evaluation-average {
  display: grid;
  grid-template-columns: auto max-content;
  white-space: nowrap;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  padding: 0.1rem 0.4rem;
  box-sizing: border-box;
  text-align: center;
  height: auto;
  min-height: 22px;
  border-radius: 5px;
  border: 1px solid transparent;
  background: var(--surface-muted);
  font-size: 0.76rem;
  font-weight: 700;
}
.evaluation-average--pos {
  border-color: color-mix(in srgb, #2ea043 55%, var(--border-color));
  background: color-mix(in srgb, #2ea043 20%, var(--surface-muted));
  color: color-mix(in srgb, #2ea043 80%, var(--text-light));
}
.evaluation-average--mid {
  border-color: color-mix(in srgb, #d29922 55%, var(--border-color));
  background: color-mix(in srgb, #d29922 20%, var(--surface-muted));
  color: color-mix(in srgb, #d29922 80%, var(--text-light));
}
.evaluation-average--neg {
  border-color: color-mix(in srgb, var(--danger) 55%, var(--border-color));
  background: color-mix(in srgb, var(--danger) 20%, var(--surface-muted));
  color: var(--danger);
}
.evaluation-average-label {
  justify-self: start;
  text-align: left;
  font-size: 0.7rem;
  font-weight: 500;
  opacity: 0.85;
}
</style>
