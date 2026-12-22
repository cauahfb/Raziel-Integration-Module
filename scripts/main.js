import { MODULE_ID, escapeHtml, previewActor, reconcileActor, validatePayload } from "./sync.js";
import { registerFeatureSection } from "./sheet.js";

class RazielIntegrationApp extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "raziel-integration-app",
    tag: "section",
    window: {
      title: "Raziel Integration",
      icon: "fa-solid fa-wand-magic-sparkles",
      resizable: true
    },
    position: { width: 620, height: 620 },
    classes: ["raziel-integration-window"]
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/main.hbs` }
  };

  constructor(options = {}) {
    super(options);
    this.importData = null;
    this.selectedActorId = "";
    this.status = "Selecione o arquivo JSON exportado pelo Raziel.";
    this.statusType = "info";
    this.report = null;
    this.connectionMessage = "Integração remota ainda não configurada.";
    this.connectionType = "info";
  }

  async _prepareContext() {
    const actors = game.actors.contents
      .filter(actor => actor.type === "character")
      .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang))
      .map(actor => ({ id: actor.id, name: actor.name, selected: actor.id === this.selectedActorId }));
    return {
      version: game.modules.get(MODULE_ID)?.version ?? "",
      actors,
      selectedActorId: this.selectedActorId,
      status: this.status,
      statusType: this.statusType,
      report: this.report,
      hasImport: Boolean(this.importData),
      fileName: this.importData?.__fileName ?? "Nenhum arquivo selecionado",
      bridgeUrl: game.settings.get(MODULE_ID, "bridgeUrl") || "",
      anonKey: game.settings.get(MODULE_ID, "anonKey") || "",
      paired: Boolean(game.settings.get(MODULE_ID, "integrationToken")),
      connectionMessage: this.connectionMessage,
      connectionType: this.connectionType
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    root.querySelector("[data-action='save-bridge']")?.addEventListener("click", async () => {
      const url = root.querySelector("#raziel-bridge-url")?.value?.trim().replace(/\/$/, "");
      const anonKey = root.querySelector("#raziel-bridge-anon")?.value?.trim();
      if (!url || !/^https:\/\//.test(url) || !anonKey) {
        this.connectionMessage = "Informe a URL do projeto Supabase e a chave anon/public.";
        this.connectionType = "error";
        return this.render();
      }
      await game.settings.set(MODULE_ID, "bridgeUrl", url);
      await game.settings.set(MODULE_ID, "anonKey", anonKey);
      this.connectionMessage = "Configuração salva. Informe o código de pareamento gerado no site Raziel.";
      this.connectionType = "success";
      this.render();
    });
    root.querySelector("[data-action='pair']")?.addEventListener("click", async () => {
      await this.pairInstallation(root.querySelector("#raziel-pair-code")?.value?.trim());
    });
    root.querySelector("[data-action='unpair']")?.addEventListener("click", async () => {
      await this.unpairInstallation();
    });
    root.querySelector("#raziel-json-file")?.addEventListener("change", async event => {
      const file = event.currentTarget.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        validatePayload(parsed);
        parsed.__fileName = file.name;
        this.importData = parsed;
        this.status = `Arquivo validado: ${parsed.talents.length} talento(s) adquirido(s).`;
        this.statusType = "success";
        this.report = null;
      } catch (error) {
        this.importData = null;
        this.status = error.message || "Não foi possível ler o arquivo.";
        this.statusType = "error";
      }
      this.render();
    });

    root.querySelector("#raziel-actor-select")?.addEventListener("change", event => {
      this.selectedActorId = event.currentTarget.value;
    });

    root.querySelector("[data-action='sync']")?.addEventListener("click", async () => {
      await this.runSync();
    });
  }

  async bridgeRequest(action, body = {}, token = null) {
    const url = game.settings.get(MODULE_ID, "bridgeUrl");
    const anonKey = game.settings.get(MODULE_ID, "anonKey");
    if (!url || !anonKey) throw new Error("Configure a URL do Supabase e a chave anon/public primeiro.");
    const bearer = token || anonKey;
    const response = await fetch(`${url}/functions/v1/raziel-foundry-bridge`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": anonKey,
        "Authorization": `Bearer ${bearer}`
      },
      body: JSON.stringify({ action, ...body })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Falha na comunicação (${response.status}).`);
    return result;
  }

  async pairInstallation(code) {
    try {
      if (!game.user.isGM) throw new Error("Somente o GM pode parear a instalação.");
      if (!code) throw new Error("Informe o código de pareamento gerado no Raziel.");
      const result = await this.bridgeRequest("pair", {
        code,
        installationName: game.world.title || "Foundry VTT",
        worldId: game.world.id
      });
      await game.settings.set(MODULE_ID, "integrationId", result.integration.id);
      await game.settings.set(MODULE_ID, "integrationToken", result.token);
      this.connectionMessage = "Instalação pareada. Aguardando comunicação com o Raziel.";
      this.connectionType = "success";
      startBridgePolling();
    } catch (error) {
      this.connectionMessage = error.message || "Não foi possível parear a instalação.";
      this.connectionType = "error";
    }
    this.render();
  }

  async unpairInstallation() {
    try {
      const token = game.settings.get(MODULE_ID, "integrationToken");
      if (token) await this.bridgeRequest("revoke", {}, token);
      await game.settings.set(MODULE_ID, "integrationToken", "");
      await game.settings.set(MODULE_ID, "integrationId", "");
      this.connectionMessage = "Instalação desvinculada.";
      this.connectionType = "info";
    } catch (error) {
      this.connectionMessage = error.message || "Não foi possível desvincular.";
      this.connectionType = "error";
    }
    this.render();
  }

  async runSync() {
    if (!game.user.isGM) {
      this.status = "Somente o mestre pode executar a sincronização.";
      this.statusType = "error";
      return this.render();
    }
    if (!this.importData) {
      this.status = "Importe um arquivo JSON válido antes de sincronizar.";
      this.statusType = "error";
      return this.render();
    }
    const actor = game.actors.get(this.selectedActorId);
    if (!actor) {
      this.status = "Selecione uma ficha de personagem válida.";
      this.statusType = "error";
      return this.render();
    }
    if (actor.type !== "character") {
      this.status = "O MVP aceita somente fichas do tipo personagem.";
      this.statusType = "error";
      return this.render();
    }
    // A importação manual aplica o snapshot ao Actor selecionado pelo GM.
    // Nome e UUID do personagem de origem no JSON são apenas metadados;
    // a sincronização remota continua validando o UUID em processRemoteRequest.
    if (game.system.id !== "dnd5e") {
      this.status = "Este módulo foi preparado para o sistema D&D 5e.";
      this.statusType = "error";
      return this.render();
    }

    this.status = `Sincronizando ${actor.name}…`;
    this.statusType = "info";
    this.report = null;
    this.render();

    try {
      const report = await reconcileActor(actor, this.importData);
      this.report = report;
      this.status = "Sincronização concluída.";
      this.statusType = "success";
      ui.notifications.info(`Raziel: ${report.created} criada(s), ${report.updated} atualizada(s), ${report.deleted} removida(s).`);
    } catch (error) {
      console.error(`${MODULE_ID} | Erro na sincronização`, error);
      this.status = error.message || "Ocorreu um erro durante a sincronização.";
      this.statusType = "error";
      ui.notifications.error("Raziel: a sincronização não foi concluída. Consulte o console para detalhes.");
    }
    this.render();
  }
}

let bridgePolling = false;
let remoteRequestInProgress = false;

async function bridgeCall(action, body = {}) {
  const url = game.settings.get(MODULE_ID, "bridgeUrl");
  const anonKey = game.settings.get(MODULE_ID, "anonKey");
  const token = game.settings.get(MODULE_ID, "integrationToken");
  if (!url || !anonKey || !token) throw new Error("Integração remota não configurada.");
  const response = await fetch(`${url}/functions/v1/raziel-foundry-bridge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "apikey": anonKey, "Authorization": `Bearer ${token}` },
    body: JSON.stringify({ action, ...body })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Erro HTTP ${response.status}`);
  return result;
}

async function processRemoteRequest(request) {
  if (remoteRequestInProgress) return;
  remoteRequestInProgress = true;
  try {
    validatePayload(request.payload);
    const actorId = String(request.actor_uuid || request.payload.character?.actorUuid || "").replace(/^Actor\./, "");
    const actor = game.actors.get(actorId);
    if (!actor || actor.type !== "character") throw new Error(`O Actor ${actorId || "(sem UUID)"} não foi encontrado neste mundo.`);
    if (game.system.id !== "dnd5e") throw new Error("A integração exige o sistema D&D 5e.");
    const preview = previewActor(actor, request.payload);
    await bridgeCall("preview", { requestId: request.id, preview });

    const confirmed = await Dialog.confirm({
      title: "Raziel — Confirmar sincronização",
      content: `<p>O Raziel solicitou a sincronização de <strong>${escapeHtml(actor.name)}</strong>.</p>
        <ul>
          <li>${preview.created} talento(s) a criar</li>
          <li>${preview.updated} talento(s) a atualizar</li>
          <li>${preview.deleted} talento(s) a remover</li>
          <li>${preview.effects} benefício(s) passivo(s)</li>
          <li>${preview.activities} atividade(s)</li>
          ${preview.unsupported.length ? `<li>Sem tradução automática: ${escapeHtml(preview.unsupported.join(", "))}</li>` : ""}
        </ul><p>Deseja aplicar essas alterações?</p>`,
      yes: () => true,
      no: () => false,
      defaultYes: false
    });

    if (!confirmed) {
      await bridgeCall("respond", { requestId: request.id, status: "cancelled", result: { message: "Cancelado pelo GM." } });
      ui.notifications.info("Raziel: sincronização cancelada pelo GM.");
      return;
    }
    const report = await reconcileActor(actor, request.payload);
    await bridgeCall("respond", { requestId: request.id, status: "completed", result: report });
    ui.notifications.info(`Raziel: ${report.created} criada(s), ${report.updated} atualizada(s), ${report.deleted} removida(s).`);
  } catch (error) {
    console.error(`${MODULE_ID} | Falha na sincronização remota`, error);
    try {
      await bridgeCall("respond", { requestId: request.id, status: "failed", errorMessage: error.message });
    } catch (reportError) {
      console.error(`${MODULE_ID} | Não foi possível devolver o erro ao Raziel`, reportError);
    }
    ui.notifications.error(`Raziel: ${error.message || "Falha na sincronização remota."}`);
  } finally {
    remoteRequestInProgress = false;
  }
}

function startBridgePolling() {
  if (bridgePolling || !game.user.isGM) return;
  bridgePolling = true;
  const poll = async () => {
    if (!game.user.isGM || !game.settings.get(MODULE_ID, "integrationToken")) {
      bridgePolling = false;
      return;
    }
    if (!remoteRequestInProgress) {
      try {
        const result = await bridgeCall("poll");
        if (result.pending && result.request) await processRemoteRequest(result.request);
      } catch (error) {
        console.warn(`${MODULE_ID} | Conexão com Raziel indisponível`, error.message);
      }
    }
    window.setTimeout(poll, 10000);
  };
  void poll();
}

Hooks.once("init", () => {
  registerFeatureSection();
  console.log(`${MODULE_ID} | Inicializando Raziel Integration`);
  game.settings.register(MODULE_ID, "bridgeUrl", { name: "URL do Supabase", scope: "world", config: false, type: String, default: "" });
  game.settings.register(MODULE_ID, "anonKey", { name: "Chave pública Supabase", scope: "world", config: false, type: String, default: "" });
  game.settings.register(MODULE_ID, "integrationId", { name: "ID da integração", scope: "world", config: false, type: String, default: "" });
  game.settings.register(MODULE_ID, "integrationToken", { name: "Token da integração", scope: "user", config: false, type: String, default: "" });
  game.settings.registerMenu(MODULE_ID, "openPanel", {
    name: "Raziel Integration",
    label: "Abrir painel",
    hint: "Importe um JSON completo exportado pelo Raziel e sincronize as Features de um personagem.",
    icon: "fas fa-wand-magic-sparkles",
    type: RazielIntegrationApp,
    restricted: true
  });
});

Hooks.once("ready", () => {
  if (game.system.id !== "dnd5e") {
    ui.notifications.warn("Raziel Integration foi desenvolvido para D&D 5e.");
  }
  game.razielIntegration = {
    open: () => {
      if (!game.user.isGM) return ui.notifications.warn("Somente o mestre pode abrir o Raziel Integration.");
      return new RazielIntegrationApp().render({ force: true });
    },
    reconcileActor
  };
  if (game.user.isGM && game.settings.get(MODULE_ID, "integrationToken")) startBridgePolling();
  console.log(`${MODULE_ID} | Pronto. Abra Configurações > Raziel Integration > Abrir painel.`);
});
