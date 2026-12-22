// Tradução dos talentos do Raziel para Features, Active Effects e Activities do D&D 5e.
export const MODULE_ID = "raziel-integration";
export const FLAG_SCOPE = MODULE_ID;

const ACTIVITY_TYPES = ["attack", "save", "damage", "heal", "utility"];
const RECHARGES = { shortRest: "sr", longRest: "lr", dawn: "dawn", turnStart: "turnStart", turn: "turn", special: null };
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const WEAPON_ATTACKS = ["mwak", "rwak"];
const SPELL_ATTACKS = ["msak", "rsak"];
const ALL_ATTACKS = [...WEAPON_ATTACKS, ...SPELL_ATTACKS];
const DAMAGE_TYPES = ["acid", "cold", "fire", "force", "lightning", "necrotic", "poison", "psychic", "radiant", "thunder", "bludgeoning", "piercing", "slashing"];
// CD de talentos definida na planilha do Raziel: 8 + proficiência + Força ou Destreza.
const TALENT_DC = "8 + @prof + max(@abilities.str.mod, @abilities.dex.mod)";
// Benefícios que são regra escrita: continuam no texto da Feature e não contam como falha.
const DESCRIPTIVE_TYPES = ["special_ability", "advantage", "disadvantage", "conditional", "rule_suppression", "damage_modifier", "recovery", "regeneration", "condition_modifier"];

export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

/* -------------------------------------------- */
/*  Validação                                   */
/* -------------------------------------------- */

export function validatePayload(payload) {
  if (!payload || typeof payload !== "object") throw new Error("O JSON não contém um objeto válido.");
  if (payload.source !== "raziel") throw new Error("O arquivo não foi exportado pelo Raziel.");
  if (payload.schemaVersion !== 1) throw new Error(`Versão de JSON não suportada: ${payload.schemaVersion ?? "ausente"}.`);
  if (payload.completeSnapshot !== true) throw new Error("O arquivo não está marcado como snapshot completo. Nenhuma ficha será alterada.");
  if (!payload.character?.name || !Array.isArray(payload.talents)) throw new Error("O arquivo precisa conter personagem e lista de talentos.");
  const ids = new Set();
  for (const talent of payload.talents) {
    if (!talent.id || !talent.name || !Number.isFinite(Number(talent.level)) || Number(talent.level) <= 0) {
      throw new Error("Existe um talento sem identificador, nome ou nível válido.");
    }
    if (ids.has(String(talent.id))) throw new Error(`O talento ${talent.name} aparece duplicado no JSON.`);
    ids.add(String(talent.id));
    if (talent.isSupreme === true || talent.type === "supreme") throw new Error("O pacote contém uma Suprema. Supremas não são sincronizadas pelo Raziel Integration.");
    if (talent.activities !== undefined && !Array.isArray(talent.activities)) throw new Error(`As atividades de ${talent.name} precisam ser uma lista.`);
    for (const activity of talent.activities ?? []) validateActivity(activity, talent);
  }
}

function validateActivity(activity, talent) {
  if (!activity?.id || !activity.name || !ACTIVITY_TYPES.includes(activity.type)) throw new Error(`Existe uma atividade inválida no talento ${talent.name}.`);
  const uses = activity.uses;
  if (uses === undefined || uses === null || uses.limited === false) return;
  if (uses.limited !== true) throw new Error(`A configuração de usos da atividade ${activity.name} é inválida.`);
  const max = Number(uses.max);
  if (!String(uses.maxFormula ?? "").trim() && (!Number.isInteger(max) || max < 1)) throw new Error(`A atividade ${activity.name} possui quantidade máxima de usos inválida.`);
  if (!(uses.recharge in RECHARGES)) throw new Error(`A atividade ${activity.name} possui tipo de recarga não suportado.`);
  if (uses.recharge === "special" && !String(uses.special ?? "").trim()) throw new Error(`A atividade ${activity.name} precisa descrever sua recarga especial.`);
}

/* -------------------------------------------- */
/*  Textos                                      */
/* -------------------------------------------- */

function richText(text) {
  const value = String(text ?? "").trim();
  if (!value) return "";
  return value.split(/\n{2,}/).map(paragraph => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`).join("");
}

function talentDescription(talent) {
  const sections = [];
  const base = richText(talent.description);
  if (base) sections.push(base);
  const known = String(talent.description ?? "").trim();
  const summaries = [...new Set((talent.effects ?? []).map(effect => String(effect.summary ?? "").trim()).filter(text => text && text !== known))];
  if (summaries.length) sections.push(`<h3>Benefícios</h3><ul>${summaries.map(text => `<li>${escapeHtml(text).replace(/\n/g, "<br>")}</li>`).join("")}</ul>`);
  const notes = (talent.activities ?? []).filter(activity => {
    const text = String(activity.description ?? "").trim();
    return text && text !== known;
  });
  if (notes.length) sections.push(`<h3>Instruções das atividades</h3><ul>${notes.map(activity => `<li><strong>${escapeHtml(activity.name)}.</strong> ${escapeHtml(activity.description).replace(/\n/g, "<br>")}</li>`).join("")}</ul>`);
  return sections.join("") || "<p>Habilidade adquirida no Raziel.</p>";
}

/* -------------------------------------------- */
/*  Efeitos passivos                            */
/* -------------------------------------------- */

function effectValue(effect, talent) {
  const params = effect.parameters ?? {};
  const formula = String(params.formula ?? "").trim();
  if (formula) return formula;
  const raw = params.value;
  const base = raw === undefined || raw === null || raw === "" ? null : Number(raw);
  const perLevel = Number(effect.scaling?.value_per_level);
  if (effect.scaling?.basis === "acquired_levels" && Number.isFinite(perLevel)) {
    const levels = Number(talent.level ?? 1);
    return base === null ? perLevel * levels : base + perLevel * Math.max(0, levels - 1);
  }
  return base;
}

function change(key, value, type = "add") {
  return { key, type, value: String(value), phase: "initial", priority: 20 };
}

function movementChange(effect, value) {
  const params = effect.parameters ?? {};
  const source = String(params.movement_type || params.movementType || params.target || "").toLowerCase();
  const match = source.match(/(walk|burrow|climb|fly|swim)/)?.[1];
  if (!match) return [];
  // "Aumenta seu deslocamento" soma ao que a ficha já tem; "ganha deslocamento de voo de X" mantém o maior valor.
  const mode = params.mode ?? (match === "walk" ? "increase" : "grant");
  return [change(`system.attributes.movement.${match}`, value, mode === "increase" ? "add" : "upgrade")];
}

function abilityList(params) {
  const list = Array.isArray(params.abilities) ? params.abilities : params.ability ? [params.ability] : [];
  return list.filter(ability => ABILITIES.includes(ability));
}

/** Retorna as mudanças do D&D 5e para um benefício; lista vazia quando ele não é automático. */
export function mapEffect(effect, talent) {
  const params = effect.parameters ?? {};
  const target = String(params.target ?? "").toLowerCase();

  if (DAMAGE_TYPES.includes(target) && effect.type === "resistance") {
    const trait = { immunity: "di", vulnerability: "dv" }[params.modifier] ?? "dr";
    return [change(`system.traits.${trait}.value`, target)];
  }
  if (target === "conditions") {
    if (params.modifier !== "immunity") return [];
    return (params.conditions ?? []).map(condition => change("system.traits.ci.value", condition));
  }
  if (target === "concentration_advantage") return [change("system.attributes.concentration.roll.mode", 1)];
  if (target === "death_save_advantage") return [change("system.attributes.death.roll.mode", 1)];

  const value = effectValue(effect, talent);
  if (value === null || value === 0 || (typeof value === "number" && !Number.isFinite(value))) return [];

  if (effect.type === "movement") return movementChange(effect, value);
  if (["darkvision", "blindsight", "tremorsense", "truesight"].includes(target)) return [change(`system.attributes.senses.ranges.${target}`, value, "upgrade")];
  if (target === "telepathy") return [change("system.traits.languages.communication.telepathy.value", value, "upgrade")];

  const abilities = abilityList(params);
  if (["saving_throw", "saving_throws", "saving_throw_bonus"].includes(target)) {
    return abilities.length ? abilities.map(a => change(`system.abilities.${a}.bonuses.save`, value)) : [change("system.bonuses.abilities.save", value)];
  }
  if (["ability_check", "ability_checks", "ability_check_bonus"].includes(target)) {
    return abilities.length ? abilities.map(a => change(`system.abilities.${a}.bonuses.check`, value)) : [change("system.bonuses.abilities.check", value)];
  }

  const attacks = (types, part) => types.map(type => change(`system.bonuses.${type}.${part}`, value));
  switch (target) {
    case "maximum_hit_points": return [change("system.attributes.hp.bonuses.overall", value)];
    case "armor_class": return [change("system.attributes.ac.bonus", value)];
    case "initiative": return [change("system.attributes.init.bonus", value)];
    case "concentration_save": return [change("system.attributes.concentration.bonuses.save", value)];
    case "death_save": return [change("system.attributes.death.bonuses.save", value)];
    case "spell_save_dc": case "spell_dc": return [change("system.bonuses.spell.dc", value)];
    case "attack_roll": case "attack_bonus": return attacks(ALL_ATTACKS, "attack");
    case "weapon_attack_roll": return attacks(WEAPON_ATTACKS, "attack");
    case "spell_attack_roll": return attacks(SPELL_ATTACKS, "attack");
    case "damage_roll": case "damage_bonus": return attacks(ALL_ATTACKS, "damage");
    case "weapon_damage_roll": return attacks(WEAPON_ATTACKS, "damage");
    case "spell_damage_roll": return attacks(SPELL_ATTACKS, "damage");
    case "skill_check": case "skill_check_bonus": return [change("system.bonuses.abilities.skill", value)];
    case "perception": case "perception_bonus": return [change("system.skills.prc.bonuses.check", value)];
    case "passive_perception": return [change("system.skills.prc.bonuses.passive", value)];
  }
  const ability = { strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha" }[target];
  return ability ? [change(`system.abilities.${ability}.value`, value)] : [];
}

function isDescriptive(effect) {
  return DESCRIPTIVE_TYPES.includes(effect.type) || ["gliding_speed", "teleport_distance"].includes(effect.parameters?.target);
}

/* -------------------------------------------- */
/*  Atividades                                  */
/* -------------------------------------------- */

function stableActivityId(value) {
  const source = String(value ?? "").replace(/[^a-zA-Z0-9]/g, "");
  return (source + "RazielActivity").slice(0, 16).padEnd(16, "0");
}

/** Identificador de 16 caracteres sempre igual para o mesmo texto. */
function stableId(text) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (const char of String(text)) {
    a = Math.imul(a ^ char.codePointAt(0), 0x01000193) >>> 0;
    b = Math.imul(b ^ char.codePointAt(0), 0x5bd1e995) >>> 0;
  }
  return (a.toString(36).padStart(7, "0") + b.toString(36).padStart(7, "0") + "Rz").slice(0, 16).padEnd(16, "0");
}

function damagePart(formula, types) {
  const raw = String(formula ?? "").trim();
  if (!raw) return null;
  const list = (Array.isArray(types) ? types : [types]).filter(Boolean).map(String);
  const match = raw.match(/^(\d*)\s*d\s*(4|6|8|10|12|20|100)\s*(?:\+\s*(.+))?$/i);
  if (match) return { number: Number(match[1] || 1), denomination: Number(match[2]), bonus: (match[3] ?? "").trim(), types: list, custom: { enabled: false, formula: "" } };
  return { number: null, denomination: null, bonus: "", types: list, custom: { enabled: true, formula: raw } };
}

function damageParts(damage) {
  const part = damagePart(damage?.formula, damage?.types?.length ? damage.types : damage?.type);
  return part ? [part] : [];
}

function usesData(activity) {
  const uses = activity.uses;
  if (uses?.limited !== true) return { uses: { spent: 0, max: "", recovery: [] }, targets: [], shared: null, special: "" };
  const period = RECHARGES[uses.recharge];
  const data = {
    spent: 0,
    max: String(uses.maxFormula ?? "").trim() || String(Number(uses.max)),
    recovery: period ? [{ period, type: "recoverAll" }] : []
  };
  const special = uses.recharge === "special" ? String(uses.special ?? "").trim() : "";
  if (uses.scope === "talent") return { uses: { spent: 0, max: "", recovery: [] }, targets: [{ type: "itemUses", target: "", value: "1" }], shared: data, special };
  return { uses: data, targets: [{ type: "activityUses", target: "", value: "1" }], shared: null, special };
}

function resolveAbility(ability, actor) {
  if (ability === "best") {
    const mod = id => Number(actor?.system.abilities?.[id]?.mod ?? 0);
    return mod("dex") > mod("str") ? "dex" : "str";
  }
  if (ability === "spellcasting") return "spellcasting";
  if (ability === "none") return "none";
  return ABILITIES.includes(ability) ? ability : "str";
}

function buildActivity(activity, talent, actor, sort) {
  const uses = usesData(activity);
  const chat = [richText(activity.description)];
  if (uses.special) chat.push(`<p><strong>Recarga especial:</strong> ${escapeHtml(uses.special)}</p>`);
  // Atividades do D&D 5e 5.3 só guardam um alcance; o longo vai escrito no cartão.
  if (activity.range?.long) chat.push(`<p><strong>Alcance longo:</strong> ${escapeHtml(activity.range.long)} m, com desvantagem.</p>`);
  const activation = activity.activation?.type || "action";
  const cost = Number(activity.activation?.cost ?? 1);
  const range = activity.range ?? {};
  const unit = range.unit || range.units || "m";
  const area = activity.target;
  const hasArea = Boolean(area?.type && area.value !== undefined && area.value !== null && area.value !== "");
  const measured = range.value !== undefined && range.value !== null && range.value !== "";
  const selfOnly = activity.targets === "self" || (!measured && !activity.targets && !hasArea && ["heal", "utility"].includes(activity.type));

  const data = {
    _id: stableActivityId(activity.id), type: activity.type, sort,
    name: String(activity.name || talent.name), img: talent.image || null,
    description: { chatFlavor: chat.filter(Boolean).join("") },
    activation: { type: activation, value: ["minute", "hour", "day"].includes(activation) ? cost : null, condition: String(activity.activation?.condition ?? ""), override: true },
    consumption: { scaling: { allowed: false }, spellSlot: false, targets: uses.targets },
    duration: { value: "", units: "inst", concentration: false, override: true },
    range: {
      value: measured ? String(range.value) : "",
      units: measured ? unit : ["self", "touch", "unlimited"].includes(range.unit) ? { unlimited: "any" }[range.unit] ?? range.unit : selfOnly || hasArea ? "self" : "any",
      special: "", override: true
    },
    target: {
      affects: { count: activity.targets === "one" ? "1" : "", type: selfOnly ? "self" : activity.targets || !hasArea ? "creature" : "" , choice: false, special: "" },
      template: hasArea
        ? { contiguous: false, count: "", type: area.type, size: String(area.value), width: area.width ? String(area.width) : "", height: "", units: area.units || "m" }
        : { contiguous: false, count: "", type: "", size: "", width: "", height: "", units: "m" },
      prompt: hasArea, override: true
    },
    uses: uses.uses,
    effects: appliedEffects(activity, talent).map(effect => ({ _id: effect._id })),
    flags: { [FLAG_SCOPE]: { managed: true, talentId: String(talent.id), activityId: String(activity.id), source: "raziel", specialRecharge: uses.special || null } }
  };

  if (activity.type === "attack") {
    const ability = resolveAbility(activity.attack?.ability, actor);
    const classification = activity.attack?.type || "spell";
    const ranged = activity.attack?.range === "ranged";
    data.attack = { ability, bonus: "", critical: { threshold: null }, flat: false, type: { value: ranged ? "ranged" : "melee", classification } };
    data.damage = { includeBase: false, critical: { bonus: "" }, parts: damageParts(activity.damage) };
    if (!measured && !ranged) Object.assign(data.range, { value: "1.5", units: "m" });
    data.target.affects = { count: "1", type: "creature", choice: false, special: "" };
  } else if (activity.type === "save") {
    const dc = activity.save?.dc ?? {};
    const abilities = [activity.save?.ability].flat().filter(ability => ABILITIES.includes(ability));
    data.save = {
      ability: abilities,
      dc: dc.type === "fixed" ? { calculation: "", formula: String(dc.value ?? 10) }
        : dc.type === "talent" ? { calculation: "", formula: TALENT_DC }
          : { calculation: "spellcasting", formula: "" }
    };
    data.damage = { onSave: activity.damage?.halfOnSuccess ? "half" : "none", parts: damageParts(activity.damage) };
  } else if (activity.type === "damage") {
    data.damage = { critical: { allow: false, bonus: "" }, parts: damageParts(activity.damage) };
  } else if (activity.type === "heal") {
    data.healing = damagePart(activity.healing?.formula || "0", activity.healing?.type || "healing");
  } else {
    data.roll = { prompt: false, visible: Boolean(activity.roll?.formula), formula: String(activity.roll?.formula ?? ""), name: String(activity.roll?.name ?? "") };
  }
  return { data, shared: uses.shared };
}

/** Efeitos que a atividade aplica no alvo pelo cartão do chat (Amedrontado, Impedido...). */
function appliedEffects(activity, talent) {
  return (activity.applies ?? []).filter(entry => entry?.conditions?.length).map((entry, index) => ({
    _id: stableId(`${activity.id}:aplica:${index}`),
    name: String(entry.name || activity.name), img: talent.image || "icons/svg/aura.svg",
    transfer: false, disabled: false, statuses: entry.conditions,
    duration: entry.duration?.value ? { value: Number(entry.duration.value), units: entry.duration.units || "rounds" } : {},
    system: { changes: [] },
    flags: { [FLAG_SCOPE]: { managed: true, talentId: String(talent.id), activityId: String(activity.id), source: "raziel" } }
  }));
}

/* -------------------------------------------- */
/*  Gravação na ficha                           */
/* -------------------------------------------- */

function invalidFormula(activity) {
  return [activity.damage?.formula, activity.healing?.formula, activity.roll?.formula, activity.uses?.maxFormula]
    .find(formula => String(formula ?? "").trim() && !Roll.validate(String(formula)));
}

function buildTalent(talent, actor) {
  const activities = {};
  const effects = [], notes = [], unsupported = [];
  let shared = null;
  (talent.activities ?? []).forEach((activity, index) => {
    // Uma fórmula errada não pode derrubar a sincronização inteira: a atividade fica de fora e aparece no relatório.
    const invalid = invalidFormula(activity);
    if (invalid) { unsupported.push(`${activity.name} (fórmula inválida: ${invalid})`); return; }
    const built = buildActivity(activity, talent, actor, index * 100000);
    activities[built.data._id] = built.data;
    shared ??= built.shared;
  });
  (talent.effects ?? []).forEach((effect, index) => {
    const changes = mapEffect(effect, talent);
    if (!changes.length) {
      (isDescriptive(effect) ? notes : unsupported).push(String(effect.name || effect.summary || talent.name));
      return;
    }
    effects.push({
      _id: stableId(`${talent.id}:efeito:${index}`),
      name: String(effect.name || talent.name), img: talent.image || "icons/svg/aura.svg",
      transfer: true, disabled: false, system: { changes },
      flags: { [FLAG_SCOPE]: { managed: true, effectId: String(effect.id), talentId: String(talent.id), source: "raziel" } }
    });
  });
  for (const activity of talent.activities ?? []) effects.push(...appliedEffects(activity, talent));
  return {
    activities, shared, effects, notes, unsupported,
    item: {
      name: String(talent.name), type: "feat", img: talent.image || "icons/svg/aura.svg",
      system: { description: { value: talentDescription(talent) }, requirements: "Desbloqueado pelo Raziel" },
      flags: { [FLAG_SCOPE]: {
        managed: true, talentId: String(talent.id), tree: String(talent.tree ?? ""), acquiredLevel: Number(talent.level),
        source: "raziel", schemaVersion: 1, activationDefinitions: (talent.effects ?? []).map(effect => effect.activation).filter(Boolean)
      } }
    }
  };
}

const managed = document => document?.flags?.[FLAG_SCOPE]?.managed === true;

function newItemData(built) {
  const data = foundry.utils.deepClone(built.item);
  data.system.activities = built.activities;
  data.effects = built.effects;
  if (built.shared) {
    data.system.uses = built.shared;
    data.flags[FLAG_SCOPE].sharedUses = true;
  }
  return data;
}

// Devolve a atualização do item; a gravação é feita em lote para todas as Features.
async function prepareItemUpdate(item, built) {
  const current = item.toObject().system.activities ?? {};
  // Atividades que saíram do Raziel, ou que mudaram de tipo, são apagadas antes; as criadas à mão ficam.
  for (const [id, activity] of Object.entries(current)) {
    if (managed(activity) && built.activities[id]?.type !== activity.type) await item.deleteActivity(id);
  }
  const update = {};
  for (const [id, next] of Object.entries(built.activities)) {
    // Mantém o gasto atual: sincronizar não devolve usos.
    if (current[id]?.type === next.type && next.uses.max) next.uses.spent = Number(current[id].uses?.spent ?? 0);
    update[`system.activities.${id}`] = next;
  }
  const hadShared = item.getFlag(FLAG_SCOPE, "sharedUses") === true;
  if (built.shared) {
    update["system.uses"] = { ...built.shared, spent: hadShared ? Number(item.toObject().system.uses?.spent ?? 0) : 0 };
    update[`flags.${FLAG_SCOPE}.sharedUses`] = true;
  } else if (hadShared) {
    update["system.uses"] = { max: "", spent: 0, recovery: [] };
    update[`flags.${FLAG_SCOPE}.sharedUses`] = false;
  }
  return foundry.utils.mergeObject({ _id: item.id, ...foundry.utils.deepClone(built.item) }, foundry.utils.expandObject(update));
}

// Compara já no formato gravado, em que o Foundry completa os campos padrão.
function effectChanged(effect, data) {
  const before = effect.toObject();
  const after = new effect.constructor({ ...before, ...data, flags: foundry.utils.mergeObject(before.flags, data.flags, { inplace: false }) }, { parent: effect.parent }).toObject();
  return ["name", "img", "transfer", "system", "flags", "statuses", "duration"]
    .some(key => !foundry.utils.objectsEqual({ value: before[key] }, { value: after[key] }));
}

async function syncEffects(item, built) {
  const wanted = new Map(built.effects.map(effect => [effect._id, effect]));
  const stale = item.effects.filter(effect => managed(effect) && !wanted.has(effect.id)).map(effect => effect.id);
  if (stale.length) await item.deleteEmbeddedDocuments("ActiveEffect", stale);
  const update = [], create = [];
  for (const effect of wanted.values()) {
    if (!item.effects.has(effect._id)) { create.push(effect); continue; }
    // O mestre pode ter desligado o efeito à mão; a sincronização respeita isso.
    const { disabled, ...data } = effect;
    if (effectChanged(item.effects.get(effect._id), data)) update.push(data);
  }
  if (update.length) await item.updateEmbeddedDocuments("ActiveEffect", update);
  if (create.length) await item.createEmbeddedDocuments("ActiveEffect", create, { keepId: true });
}

export async function reconcileActor(actor, payload) {
  validatePayload(payload);
  const existing = actor.items.filter(managed);
  const byTalent = new Map(existing.map(item => [String(item.flags[FLAG_SCOPE].talentId), item]));
  const incoming = new Set(payload.talents.map(talent => String(talent.id)));
  const report = { created: 0, updated: 0, deleted: 0, effectsApplied: 0, activitiesCreated: 0, descriptive: 0, unsupportedEffects: 0, features: [] };

  // Primeiro cria/atualiza; a remoção fica para o fim, para não perder nada numa sincronização parcial.
  const creation = [], updates = [];
  for (const talent of payload.talents) {
    const built = buildTalent(talent, actor);
    const item = byTalent.get(String(talent.id));
    if (item) {
      await syncEffects(item, built);
      updates.push(await prepareItemUpdate(item, built));
      report.updated++;
    } else creation.push(newItemData(built));
    const feature = {
      name: talent.name, level: talent.level,
      effectsApplied: built.effects.filter(effect => effect.transfer).length,
      activitiesCreated: Object.keys(built.activities).length,
      descriptive: built.notes.length, unsupportedEffects: built.unsupported.length, unsupportedNames: built.unsupported
    };
    report.effectsApplied += feature.effectsApplied;
    report.activitiesCreated += feature.activitiesCreated;
    report.descriptive += feature.descriptive;
    report.unsupportedEffects += feature.unsupportedEffects;
    report.features.push(feature);
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  // As Features novas entram completas e de uma vez só: a ficha não passa por estados pela metade.
  if (creation.length) report.created = (await actor.createEmbeddedDocuments("Item", creation)).length;

  const stale = existing.filter(item => !incoming.has(String(item.flags[FLAG_SCOPE].talentId)));
  if (stale.length) await actor.deleteEmbeddedDocuments("Item", stale.map(item => item.id));
  report.deleted = stale.length;
  return report;
}

export function previewActor(actor, payload) {
  const existing = actor.items.filter(managed);
  const known = new Set(existing.map(item => String(item.flags[FLAG_SCOPE].talentId)));
  const incoming = new Set(payload.talents.map(talent => String(talent.id)));
  const built = payload.talents.map(talent => buildTalent(talent, actor));
  return {
    created: payload.talents.filter(talent => !known.has(String(talent.id))).length,
    updated: payload.talents.filter(talent => known.has(String(talent.id))).length,
    deleted: existing.filter(item => !incoming.has(String(item.flags[FLAG_SCOPE].talentId))).length,
    activities: built.reduce((sum, talent) => sum + Object.keys(talent.activities).length, 0),
    effects: built.reduce((sum, talent) => sum + talent.effects.filter(effect => effect.transfer).length, 0),
    unsupported: built.flatMap(talent => talent.unsupported),
    character: actor.name
  };
}
