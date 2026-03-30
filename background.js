// YouTube → NocoDB Tracker - Background Service Worker v2.0
// Basé sur l'architecture Reddit Tracker v7.4 (éprouvée)
// Pas de polling (YouTube n'a pas d'API publique pour les commentaires)
// Détection 100% côté content script (clic + DOM observer)

var MAX_LOGS = 500;

// Cache local des URLs déjà envoyées (anti-doublon sans appel API)
var urlsSentToAirtable = {};

async function hydrateUrlCache() {
  try {
    var d = await new Promise((r) => {
      chrome.storage.local.get("urlsSentCache", (data) => {
        r(data);
      });
    });
    if (d.urlsSentCache && typeof d.urlsSentCache === "object") {
      urlsSentToAirtable = d.urlsSentCache;
      var cutoff = Date.now() - 24 * 3600000;
      var keys = Object.keys(urlsSentToAirtable);
      var purged = 0;
      keys.forEach((k) => {
        if (urlsSentToAirtable[k] < cutoff) {
          delete urlsSentToAirtable[k];
          purged++;
        }
      });
      console.log(
        "[DEBUG-FIX] Cache URLs hydraté : " +
          (keys.length - purged) +
          " entrées (purgé " +
          purged +
          " > 24h)",
      );
    }
  } catch (e) {
    console.warn("[Background] hydrateUrlCache échoué:", e.message);
  }
}

function persistUrlCache() {
  chrome.storage.local.set({ urlsSentCache: urlsSentToAirtable });
}

// Hydrate nocoMap depuis chrome.storage.local
async function hydrateAirtableMap() {
  try {
    var d = await new Promise((r) => {
      chrome.storage.local.get("airtableMapCache", (data) => {
        r(data);
      });
    });
    if (d.airtableMapCache?.ts && Date.now() - d.airtableMapCache.ts < 60 * 60000) {
      nocoMap.clients = d.airtableMapCache.clients || {};
      nocoMap.platformYouTube = d.airtableMapCache.platformYouTube || nocoMap.platformYouTube;
      console.log(
        "[Background] Map hydratée depuis cache —",
        Object.keys(nocoMap.clients).length,
        "clients",
      );
      return true;
    }
  } catch (e) {
    console.warn("[Background] hydrateAirtableMap échoué:", e.message);
  }
  return false;
}

async function sendBatchToNocoDB(config, items) {
  try {
    var f = config.fields || DEFAULT_CONFIG.fields;
    var keywords = config.keywords || DEFAULT_CONFIG.keywords || [];

    var rows = items.map((item) => {
      var data = item.data;
      var row = {};
      row[f.channel || "Chaîne youtube"] = data.channel || "";
      row[f.channel2 || "Chaîne"] = data.channel || "";
      row[f.content || "Contenu"] = (data.content || "").substring(0, 10000);
      row[f.url || "URL Vidéo"] = data.url || "";
      row[f.title || "Titre Vidéo"] = data.title || "";
      var dateField = f.date?.trim() ? f.date : "Date";
      row[dateField] = data.timestamp || new Date().toISOString();

      var total = `${data.content || ""} ${data.title || ""} ${data.channel || ""}`;
      var mentionsKeyword =
        keywords.length > 0 && keywords.some((k) => total.toLowerCase().includes(k.toLowerCase()));
      if (mentionsKeyword) {
        row[f.keyword || "🔔 Mention mot-clé"] = true;
      }
      return row;
    });

    if (rows.length === 1) {
      var resp = await fetch(`${NC.baseUrl}/${NC.baseId}/${NC.tableId}`, {
        method: "POST",
        headers: { "xc-token": NC.token, "Content-Type": "application/json" },
        body: JSON.stringify(rows[0]),
      });
      var json = await resp.json();
      if (resp.ok) {
        console.log("[Background] ✅ Envoyé :", 1, "record");
        return { success: true, count: 1 };
      }
      return { success: false, error: json.msg || json.message || `HTTP ${resp.status}` };
    }

    var bulkResp = await fetch(
      `${NC.baseUrl.replace("/noco", "/bulk/noco")}/${NC.baseId}/${NC.tableId}`,
      {
        method: "POST",
        headers: { "xc-token": NC.token, "Content-Type": "application/json" },
        body: JSON.stringify(rows),
      },
    );
    if (bulkResp.ok) {
      console.log("[Background] ✅ Batch envoyé :", rows.length, "records");
      return { success: true, count: rows.length };
    }
    var errJson = await bulkResp.json().catch(() => ({}));
    return { success: false, error: errJson.msg || `HTTP ${bulkResp.status}` };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// Persiste nocoMap dans chrome.storage.local
function persistAirtableMap() {
  chrome.storage.local.set({
    airtableMapCache: {
      clients: nocoMap.clients,
      platformYouTube: nocoMap.platformYouTube,
      ts: Date.now(),
    },
  });
}

// ─── Config NocoDB ────────────────────────────────────────────────────────────
var NC = {
  token: "huKfnUdLoeCjaUTBdc-qleQoAsdyrREMq8_7SNHf",
  baseId: "pv95s0yyapcs378",
  baseUrl: "http://localhost:8080/api/v1/db/data/noco",
  tableId: "mlr76jsdkwihd4x", // Données YouTube
  clientsTable: "m2tc8t5id1yg8co",
  plateformesTable: "m7e6j31mnyyomvb",
};

var DEFAULT_CONFIG = {
  tableId: NC.tableId,
  keywords: ["shine"],
  fields: {
    channel: "Chaîne youtube",
    content: "Contenu",
    url: "URL Vidéo",
    title: "Titre Vidéo",
    date: "Date",
    keyword: "🔔 Mention mot-clé",
    channel2: "Chaîne",
  },
};

var nocoMap = {
  clients: {},
  platformYouTube: null,
};

var activeClientId = null;
var activeClientName = null;
var newEntriesCount = 0;

// ─── Démarrage ────────────────────────────────────────────────────────────────

chrome.alarms.get("keepalive", (a) => {
  if (!a) chrome.alarms.create("keepalive", { periodInMinutes: 1 });
});
chrome.alarms.get("airtable_map", (a) => {
  if (!a) chrome.alarms.create("airtable_map", { periodInMinutes: 60 });
});
// Nettoyer l'ancienne alarme flush_queue si elle existe encore
chrome.alarms.clear("flush_queue");

async function startup() {
  await sleep(300);
  await hydrateUrlCache();
  await forceInitConfig();
  await loadActiveClient();
  var mapFromCache = await hydrateAirtableMap();
  if (!mapFromCache) await buildAirtableMap();
  // Ré-injecter le content script dans les onglets YouTube déjà ouverts
  // (évite les "Extension context invalidated" après rechargement de l'extension)
  try {
    var tabs = await chrome.tabs.query({ url: ["https://*.youtube.com/*"] });
    for (var i = 0; i < tabs.length; i++) {
      chrome.scripting
        .executeScript({
          target: { tabId: tabs[i].id },
          files: ["content.js"],
        })
        .catch(() => {});
    }
    if (tabs.length > 0)
      console.log("[Background] Content script ré-injecté dans", tabs.length, "onglet(s) YouTube");
  } catch (e) {
    console.warn("[Background] Ré-injection impossible:", e.message);
  }
}
startup();

async function forceInitConfig() {
  return new Promise((resolve) => {
    chrome.storage.local.get("airtableConfig", (r) => {
      var existing = r.airtableConfig || {};
      var merged = {
        tableId: NC.tableId,
        keywords: existing.keywords?.length ? existing.keywords : DEFAULT_CONFIG.keywords,
        fields: DEFAULT_CONFIG.fields,
      };
      chrome.storage.local.set({ airtableConfig: merged }, () => {
        console.log("[Background] ✅ Config chargée");
        resolve();
      });
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get("airtableConfig", (r) => {
    var existing = r.airtableConfig || {};
    var merged = Object.assign({}, DEFAULT_CONFIG, {
      tableId: NC.tableId,
      keywords: existing.keywords || DEFAULT_CONFIG.keywords,
      fields: DEFAULT_CONFIG.fields,
    });
    chrome.storage.local.set({ airtableConfig: merged });
    console.log("[Background] ✅ Config initialisée");
  });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "keepalive") return;
  if (alarm.name === "airtable_map") buildAirtableMap();
});

// ─── Port persistant (keepalive MV3) ──────────────────────────────────────────

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "yt-tracker-keepalive") return;

  port.onMessage.addListener((msg) => {
    if (msg.action === "heartbeat") return;

    if (msg.action === "log_youtube_action") {
      console.log(
        "[Background] 📩 Commentaire reçu via port:",
        msg.data?.content ? msg.data.content.substring(0, 50) : "(vide)",
      );
      handleYouTubeAction(msg.data)
        .then((res) => {
          if (res.success && !res.skipped) {
            console.log("[Background] ✅ NocoDB OK — ID:", res.recordId);
          } else if (res.skipped) {
            console.log("[Background] ⏭ Doublon ignoré");
          } else {
            console.error("[Background] ❌ NocoDB ERREUR:", res.error);
          }
          try {
            port.postMessage({ action: "ack", result: res });
          } catch (_e) {}
        })
        .catch((err) => {
          console.error("[Background] ❌ Exception handleYouTubeAction:", err.message);
          try {
            port.postMessage({ action: "ack", result: { success: false, error: err.message } });
          } catch (_e2) {}
        });
    }
  });

  port.onDisconnect.addListener(() => {
    console.log("[Background] Port déconnecté (onglet fermé ou navigation)");
  });
});

// ─── Messages ─────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.action === "log_youtube_action") {
    console.log(
      "[Background] 📩 Commentaire reçu via sendMessage:",
      msg.data?.content ? msg.data.content.substring(0, 50) : "(vide)",
    );
    handleYouTubeAction(msg.data).then((res) => {
      if (res.success && !res.skipped) console.log("[Background] ✅ NocoDB OK — ID:", res.recordId);
      else if (res.skipped) console.log("[Background] ⏭ Doublon ignoré");
      else console.error("[Background] ❌ Erreur NocoDB:", res.error);
      reply(res);
    });
    return true;
  }

  if (msg.action === "setActiveClient") {
    activeClientId = msg.clientId || null;
    activeClientName = msg.clientName || null;
    chrome.storage.local.set({
      activeClientId: activeClientId,
      activeClientName: activeClientName,
    });
    reply({ ok: true });
    return true;
  }
  if (msg.action === "popupOpened") {
    newEntriesCount = 0;
    chrome.action.setBadgeText({ text: "" });
    reply({ ok: true });
    return true;
  }
  if (msg.action === "getClients") {
    var cachedClients = Object.values(nocoMap.clients);
    if (cachedClients.length > 0) {
      reply({ clients: cachedClients, fromCache: true });
      return true;
    }
    fetch(`${NC.baseUrl}/${NC.baseId}/${NC.clientsTable}?limit=500&fields=Client`, {
      headers: { "xc-token": NC.token },
    })
      .then((r) => r.json())
      .then((json) => {
        var clients = (json.list || [])
          .filter((r) => r.Client)
          .map((r) => ({ id: r.Id, name: r.Client }));
        clients.forEach((c) => {
          nocoMap.clients[normalizeName(c.name)] = c;
        });
        reply({ clients: clients, fromCache: false });
      })
      .catch(() => {
        reply({ clients: [] });
      });
    return true;
  }
  if (msg.action === "refreshClients") {
    nocoMap.clients = {};
    fetch(`${NC.baseUrl}/${NC.baseId}/${NC.clientsTable}?limit=500&fields=Client`, {
      headers: { "xc-token": NC.token },
    })
      .then((r) => r.json())
      .then((json) => {
        var clients = (json.list || [])
          .filter((r) => r.Client)
          .map((r) => ({ id: r.Id, name: r.Client }));
        clients.forEach((c) => {
          nocoMap.clients[normalizeName(c.name)] = c;
        });
        reply({ clients: clients });
      })
      .catch(() => {
        reply({ clients: [] });
      });
    return true;
  }
  if (msg.action === "get_logs") {
    getLogs().then((logs) => {
      reply({ logs: logs });
    });
    return true;
  }
  if (msg.action === "clear_logs") {
    chrome.storage.local.set({ logs: [] }, () => {
      reply({ ok: true });
    });
    return true;
  }
  if (msg.action === "get_config") {
    getConfig().then((cfg) => {
      reply({ config: cfg });
    });
    return true;
  }
  if (msg.action === "testConnection") {
    fetch(`${NC.baseUrl}/${NC.baseId}/${NC.tableId}?limit=1`, {
      headers: { "xc-token": NC.token },
    })
      .then((r) => {
        if (r.ok)
          reply({ ok: true, msg: '✅ Connexion NocoDB OK — table "Données YouTube" accessible' });
        else reply({ ok: false, msg: `❌ NocoDB erreur ${r.status}` });
      })
      .catch((e) => {
        reply({ ok: false, msg: `❌ ${e.message}` });
      });
    return true;
  }
  if (msg.action === "reloadConfig") {
    buildAirtableMap();
    reply({ ok: true });
    return true;
  }
  if (msg.action === "getAirtableMap") {
    reply({ map: nocoMap });
    return true;
  }
});

// ─── Client actif ─────────────────────────────────────────────────────────────

async function loadActiveClient() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["activeClientId", "activeClientName"], (data) => {
      activeClientId = data.activeClientId || null;
      activeClientName = data.activeClientName || null;
      resolve();
    });
  });
}

// ─── Map NocoDB ───────────────────────────────────────────────────────────────

function normalizeName(str) {
  return str
    .toLowerCase()
    .replace(/[\u{1F300}-\u{1FFFF}]/gu, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

async function buildAirtableMap() {
  try {
    // Charger les clients
    var cRes = await fetch(
      `${NC.baseUrl}/${NC.baseId}/${NC.clientsTable}?limit=500&fields=Client`,
      {
        headers: { "xc-token": NC.token },
      },
    );
    if (cRes.ok) {
      var cJson = await cRes.json();
      (cJson.list || []).forEach((r) => {
        var rawName = r.Client || "";
        nocoMap.clients[normalizeName(rawName)] = { id: r.Id, name: rawName };
      });
    }

    // Charger la plateforme YouTube
    var pRes = await fetch(
      `${NC.baseUrl}/${NC.baseId}/${NC.plateformesTable}?limit=500&fields=Plateforme`,
      {
        headers: { "xc-token": NC.token },
      },
    );
    if (pRes.ok) {
      var pJson = await pRes.json();
      (pJson.list || []).forEach((r) => {
        var name = r.Plateforme || "";
        if (normalizeName(name).includes("youtube")) {
          nocoMap.platformYouTube = name;
        }
      });
    }

    persistAirtableMap();
    console.log(
      "[Background] Map chargée —",
      Object.keys(nocoMap.clients).length,
      "clients, YouTube platform:",
      !!nocoMap.platformYouTube,
    );
  } catch (e) {
    console.error("[Background] Erreur buildAirtableMap:", e.message);
  }
}

// ─── Traitement d'un commentaire YouTube ──────────────────────────────────────

async function handleYouTubeAction(data) {
  var config = await getConfig();
  if (!config) return { success: false, error: "Config manquante" };

  var dedupKey = `${data.url}|${String(data.content).substring(0, 50)}`;
  if (urlsSentToAirtable[dedupKey]) {
    console.log("[Background] ⏭ Doublon ignoré (cache local)");
    return { success: true, skipped: true };
  }

  var logId = Date.now() + Math.random();
  var item = {
    data: data,
    logId: logId,
    dedupKey: dedupKey,
    clientId: activeClientId,
    platformYouTube: nocoMap.platformYouTube,
  };

  var result = await sendBatchToNocoDB(config, [item]);

  if (result.success) {
    urlsSentToAirtable[dedupKey] = Date.now();
    persistUrlCache();
    await addLog(
      Object.assign({}, data, { id: logId, success: true, clientName: activeClientName }),
    );
    console.log("[Background] ✅ Envoyé direct NocoDB");
  } else {
    await addLog(
      Object.assign({}, data, {
        id: logId,
        success: false,
        error: result.error,
        clientName: activeClientName,
      }),
    );
    console.error("[Background] ❌ Erreur NocoDB:", result.error);
  }

  newEntriesCount++;
  chrome.action.setBadgeText({ text: String(newEntriesCount) });
  chrome.action.setBadgeBackgroundColor({ color: "#ff0000" });

  return result;
}

// ─── Logs ─────────────────────────────────────────────────────────────────────

async function getLogs() {
  return new Promise((r) => {
    chrome.storage.local.get("logs", (d) => {
      r(d.logs || []);
    });
  });
}

async function addLog(log) {
  var logs = await getLogs();
  logs.unshift(log);
  return new Promise((r) => {
    chrome.storage.local.set({ logs: logs.slice(0, MAX_LOGS) }, r);
  });
}

async function _updateLog(id, patch) {
  var logs = await getLogs();
  var idx = logs.findIndex((l) => l.id === id);
  if (idx !== -1) {
    Object.assign(logs[idx], patch);
    chrome.storage.local.set({ logs: logs });
  }
}

// ─── Config ───────────────────────────────────────────────────────────────────

async function getConfig() {
  return new Promise((r) => {
    chrome.storage.local.get("airtableConfig", (d) => {
      r(d.airtableConfig || DEFAULT_CONFIG);
    });
  });
}

function sleep(ms) {
  return new Promise((r) => {
    setTimeout(r, ms);
  });
}

console.log("[Background] YouTube Tracker v2.0 (NocoDB) démarré ✅");
