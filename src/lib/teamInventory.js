const META_SEPARATOR = "|";
const LOCAL_META_KEY = "tu-valu-team-batch-meta";
export const EPHEMERAL_TTL_MS = 24 * 60 * 60 * 1000;

function getSafeLocalStorage() {
  try {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    if (!desc || desc.get) {
      // In browser, window.localStorage works; in Node without --localstorage-file, accessing getter warns/returns undefined
      if (typeof window === "undefined") return null;
    }
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readLocalBatchMetaMap() {
  const ls = getSafeLocalStorage();
  if (!ls) return {};
  try {
    return JSON.parse(ls.getItem(LOCAL_META_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export function writeLocalBatchMeta(batchId, meta) {
  const ls = getSafeLocalStorage();
  if (!batchId || !ls) return;
  try {
    const all = readLocalBatchMetaMap();
    if (meta === null) {
      delete all[batchId];
    } else {
      all[batchId] = meta;
    }
    ls.setItem(LOCAL_META_KEY, JSON.stringify(all));
  } catch {
    /* Ignore storage quota errors */
  }
}

/**
 * Decode a raw tu_teams.color value into a clean CSS color and optional batch metadata.
 * Format when metadata is present: "#FF0000|{\"pinned\":true,\"label\":\"Volley\"}"
 */
export function decodeTeamColor(rawColor) {
  if (!rawColor || typeof rawColor !== "string") {
    return { color: null, meta: null };
  }
  const sepIndex = rawColor.indexOf(META_SEPARATOR);
  if (sepIndex === -1) {
    return { color: rawColor, meta: null };
  }
  const color = rawColor.slice(0, sepIndex) || null;
  const jsonPart = rawColor.slice(sepIndex + 1);
  try {
    const parsed = JSON.parse(jsonPart);
    return {
      color,
      meta: parsed && typeof parsed === "object" ? parsed : null,
    };
  } catch {
    return { color, meta: null };
  }
}

/**
 * Encode a clean CSS color and optional batch metadata back into tu_teams.color.
 * Metadata is only attached when provided (typically on the first team of a batch,
 * or all teams of a batch for redundancy if the first team is deleted).
 */
export function encodeTeamColor(color, meta = null) {
  const cleanColor = decodeTeamColor(color).color || "";
  if (!meta) return cleanColor || null;
  const payload = {
    pinned: Boolean(meta.pinned),
    ephemeral: meta.pinned ? false : Boolean(meta.ephemeral ?? true),
    label: String(meta.label || "").trim(),
    classIds: Array.isArray(meta.classIds) ? meta.classIds : [],
  };
  return `${cleanColor}${META_SEPARATOR}${JSON.stringify(payload)}`;
}

/**
 * Format an ISO timestamp as a short French date (e.g. "20 déc." or "14 févr.").
 */
export function formatFrenchShortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("fr-CA", {
    day: "numeric",
    month: "short",
  });
}

/**
 * Build a default label for a newly created team batch (e.g. "Volley · 20 déc." or "101 · 20 déc.").
 */
export function defaultBatchLabel({ evalTitle = "", classNames = [], date = new Date() } = {}) {
  const dateLabel = formatFrenchShortDate(date.toISOString());
  const prefix = evalTitle.trim() || classNames.filter(Boolean).join(", ");
  return prefix ? `${prefix} · ${dateLabel}` : `Équipes · ${dateLabel}`;
}

/**
 * Check whether a batch is an expired ephemeral composition (> 24h old and not pinned).
 * Legacy batches (where meta === null, created before ephemeral mode existed) do NOT auto-expire.
 */
export function isBatchExpired(batch, nowMs = Date.now()) {
  if (!batch || batch.pinned || !batch.ephemeral) return false;
  if (!batch.createdAt) return false;
  const createdMs = new Date(batch.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs > EPHEMERAL_TTL_MS;
}

/**
 * Normalize raw tu_teams rows + tu_student_teams relationships into:
 * - normalizedTeams: teams with clean CSS `.color` and `.batchKey`
 * - batches: ordered list (newest first) of inventory compositions
 */
export function buildTeamInventory(
  rawTeams = [],
  relationships = [],
  allStudents = [],
  classes = [],
) {
  const studentById = new Map(allStudents.map((s) => [s.id, s]));
  const classNameById = new Map(classes.map((c) => [c.id, c.name]));

  const studentsByTeamId = new Map();
  for (const rel of relationships) {
    if (!studentsByTeamId.has(rel.team_id)) {
      studentsByTeamId.set(rel.team_id, []);
    }
    studentsByTeamId.get(rel.team_id).push(rel.student_id);
  }

  const normalizedTeams = rawTeams.map((t) => {
    const rawSource = t.raw_color ?? t.color;
    const { color, meta } = decodeTeamColor(rawSource);
    return {
      ...t,
      raw_color: rawSource,
      color,
      _meta: meta ?? t._meta ?? null,
      batchKey: t.batch_id || "legacy",
    };
  });

  const batchMap = new Map();
  for (const team of normalizedTeams) {
    const key = team.batchKey;
    if (!batchMap.has(key)) {
      batchMap.set(key, {
        id: key,
        batchId: team.batch_id || null,
        createdAt: team.created_at || null,
        teams: [],
        meta: null,
      });
    }
    const entry = batchMap.get(key);
    entry.teams.push(team);
    if (!entry.meta && team._meta) {
      entry.meta = team._meta;
    }
    if (
      team.created_at &&
      (!entry.createdAt ||
        new Date(team.created_at) > new Date(entry.createdAt))
    ) {
      entry.createdAt = team.created_at;
    }
  }

  const batches = [];
  const localMetaByBatch = readLocalBatchMetaMap();
  for (const entry of batchMap.values()) {
    // Stable order of teams inside a batch
    entry.teams.sort(
      (a, b) =>
        new Date(a.created_at || 0) - new Date(b.created_at || 0) ||
        String(a.id).localeCompare(String(b.id)),
    );

    const effectiveMeta = localMetaByBatch[entry.id]
      ? { ...(entry.meta || {}), ...localMetaByBatch[entry.id] }
      : entry.meta;

    const teamStudentMap = {};
    const inferredClassIds = new Set(effectiveMeta?.classIds || []);
    let totalAssigned = 0;

    for (const team of entry.teams) {
      const sIds = studentsByTeamId.get(team.id) || [];
      for (const sid of sIds) {
        teamStudentMap[sid] = team.id;
        totalAssigned++;
        const st = studentById.get(sid);
        if (st) {
          for (const cid of st.class_ids || [st.class_id]) {
            if (cid) inferredClassIds.add(cid);
          }
        }
      }
    }

    const classIds = [...inferredClassIds];
    const classNames = classIds
      .map((cid) => classNameById.get(cid))
      .filter(Boolean);
    const dateShort = formatFrenchShortDate(entry.createdAt);
    const pinned = Boolean(effectiveMeta?.pinned);
    const ephemeral = pinned ? false : Boolean(effectiveMeta?.ephemeral ?? false);
    const customLabel = effectiveMeta?.label?.trim() || "";
    const fallbackLabel =
      entry.id === "legacy"
        ? "Anciennes équipes"
        : classNames.length
          ? `${classNames.join(", ")} · ${dateShort}`
          : `Équipes · ${dateShort}`;

    let remainingHours = null;
    if (ephemeral && !pinned && entry.createdAt) {
      const elapsed = Date.now() - new Date(entry.createdAt).getTime();
      if (Number.isFinite(elapsed)) {
        remainingHours = Math.max(
          1,
          Math.ceil((EPHEMERAL_TTL_MS - elapsed) / 3_600_000),
        );
      }
    }

    batches.push({
      id: entry.id,
      batchId: entry.batchId,
      createdAt: entry.createdAt,
      dateLabel: dateShort,
      pinned,
      ephemeral,
      remainingHours,
      label: customLabel || fallbackLabel,
      customLabel,
      classIds,
      classNames,
      teams: entry.teams,
      studentTeamMap: teamStudentMap,
      studentCount: totalAssigned,
    });
  }

  // Sort: Pinned (Pérennes) first, then newest createdAt first within each group
  batches.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
  );

  return { normalizedTeams, batches };
}

/**
 * Delete a team batch and its student-team memberships from Supabase.
 */
export async function deleteTeamBatchFromDb(supabase, batch) {
  if (!batch || !batch.teams?.length) return;
  writeLocalBatchMeta(batch.id, null);
  const teamIds = batch.teams.map((t) => t.id);
  const { error: relErr } = await supabase
    .from("tu_student_teams")
    .delete()
    .in("team_id", teamIds);
  if (relErr) throw relErr;

  const { error: teamErr } = await supabase
    .from("tu_teams")
    .delete()
    .in("id", teamIds);
  if (teamErr) throw teamErr;
}

/**
 * Update metadata (pinned / activity label) on all teams of an existing batch.
 * Also mirrors immediately into localStorage so legacy rows (e.g. null user_id)
 * always retain their pinned state & activity name reliably.
 */
export async function updateTeamBatchMetaInDb(supabase, batch, nextMeta) {
  if (!batch || !batch.teams?.length) return;
  const mergedMeta = {
    pinned: nextMeta.pinned ?? batch.pinned,
    ephemeral: (nextMeta.pinned ?? batch.pinned) ? false : true,
    label: nextMeta.label !== undefined ? nextMeta.label : batch.label,
    classIds: nextMeta.classIds ?? batch.classIds,
  };

  // Immediate local persistence guarantees instant UI reflection even on legacy rows
  writeLocalBatchMeta(batch.id, mergedMeta);

  await Promise.all(
    batch.teams.map(async (team) => {
      const encoded = encodeTeamColor(team.color, mergedMeta);
      const { error } = await supabase
        .from("tu_teams")
        .update({ color: encoded })
        .eq("id", team.id);
      if (error) throw error;
    }),
  );
}
