// Seção "Características de Raziel" na aba Características da ficha de personagem do D&D 5e.
import { FLAG_SCOPE } from "./sync.js";

const GROUP = "raziel";

function insertSection(sections) {
  if (!Array.isArray(sections) || !sections.length || sections.some(section => section.id === GROUP)) return;
  // Fica logo depois das características de classe; o agrupamento por ativas/passivas não muda.
  const index = sections.findIndex(section => section.order >= 100);
  sections.splice(index < 0 ? sections.length : index, 0, {
    id: GROUP, order: 50, label: "Características de Raziel", items: [],
    columns: sections[0].columns, groups: { origin: GROUP }, dataset: { "group-origin": GROUP }
  });
}

export function registerFeatureSection() {
  Hooks.on("dnd5e.prepareSheetContext", (sheet, partId, context) => {
    if (partId !== "features" || sheet.actor?.type !== "character") return;
    const entries = sheet.actor.items
      .filter(item => item.flags?.[FLAG_SCOPE]?.managed === true)
      .map(item => context.itemContext?.[item.id]).filter(Boolean);
    if (!entries.length) return;
    for (const entry of entries) {
      entry.groups = { ...entry.groups, origin: GROUP };
      entry.dataset = { ...entry.dataset, "group-origin": GROUP };
    }
    if (context.sections) return insertSection(context.sections);
    // O D&D 5e 5.3 chama este gancho antes de montar as seções: a nossa entra quando a lista for atribuída.
    Object.defineProperty(context, "sections", {
      configurable: true, enumerable: true, get: () => undefined,
      set(sections) {
        insertSection(sections);
        Object.defineProperty(context, "sections", { configurable: true, enumerable: true, writable: true, value: sections });
      }
    });
  });
}
