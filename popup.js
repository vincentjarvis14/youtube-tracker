// popup.js v2.0 — YouTube Tracker
// Basé sur l'architecture Reddit Tracker popup.js v4

function $(id) {
  return document.getElementById(id);
}

function showToast(msg, type) {
  type = type || "success";
  var t = $("toast");
  t.className = `show ${type}`;
  $("toastIcon").textContent = type === "success" ? "✅" : "❌";
  $("toastMsg").textContent = msg;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => {
    t.className = t.className.replace("show", "").trim();
  }, 2500);
}

function timeAgo(ts) {
  if (!ts) return "—";
  var d = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
  if (d < 60) return `${d}s`;
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  return `${Math.floor(d / 86400)}j`;
}

// ──────────────────────────────────────────────
// TABS
// ──────────────────────────────────────────────
function initTabs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => {
        t.classList.remove("active");
      });
      document.querySelectorAll(".panel").forEach((p) => {
        p.classList.remove("active");
      });
      tab.classList.add("active");
      $(`panel-${tab.dataset.tab}`).classList.add("active");
    });
  });
}

// ──────────────────────────────────────────────
// SÉLECTEUR CLIENT ACTIF
// ──────────────────────────────────────────────
var clientsList = [];
var activeClientId = null;
var activeClientName = null;

function loadClients() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["activeClientId", "activeClientName"], (data) => {
      activeClientId = data.activeClientId || null;
      activeClientName = data.activeClientName || null;

      chrome.runtime.sendMessage({ action: "getClients" }, (res) => {
        if (chrome.runtime.lastError) {
          clientsList = [];
          resolve([]);
          return;
        }
        clientsList = res?.clients ? res.clients : [];
        resolve(clientsList);
      });
    });
  });
}

function refreshClients() {
  var btn = $("btnRefreshClients");
  if (btn) {
    btn.textContent = "⏳";
    btn.disabled = true;
  }
  chrome.runtime.sendMessage({ action: "refreshClients" }, (res) => {
    clientsList = res?.clients ? res.clients : [];
    renderClientSelector();
    if (btn) {
      btn.textContent = "🔄";
      btn.disabled = false;
    }
    showToast(`${clientsList.length} client(s) rechargé(s)`, "success");
  });
}

function renderClientSelector() {
  var valEl = $("clientSelectorValue");
  var dotEl = $("clientDot");

  if (activeClientName) {
    valEl.textContent = activeClientName;
    valEl.classList.remove("none");
    dotEl.style.background = "#ff0000";
    dotEl.style.boxShadow = "0 0 8px rgba(255,0,0,0.5)";
  } else {
    valEl.textContent = "Aucun sélectionné";
    valEl.classList.add("none");
    dotEl.style.background = "rgba(255,255,255,0.2)";
    dotEl.style.boxShadow = "none";
  }

  var dropdown = $("clientDropdown");
  dropdown.innerHTML = "";

  var noneOpt = document.createElement("div");
  noneOpt.className = `client-option${!activeClientId ? " active" : ""}`;
  noneOpt.innerHTML =
    '<span class="client-option-name client-option-none">— Aucun client —</span><span class="client-option-check">✓</span>';
  noneOpt.addEventListener("click", () => {
    setActiveClient(null, null);
  });
  dropdown.appendChild(noneOpt);

  clientsList.forEach((c) => {
    var opt = document.createElement("div");
    opt.className = `client-option${activeClientId === c.id ? " active" : ""}`;
    opt.innerHTML =
      '<span class="client-option-name">' +
      c.name +
      '</span><span class="client-option-check">✓</span>';
    opt.addEventListener("click", () => {
      setActiveClient(c.id, c.name);
    });
    dropdown.appendChild(opt);
  });
}

function setActiveClient(id, name) {
  activeClientId = id;
  activeClientName = name;
  chrome.storage.local.set({ activeClientId: id, activeClientName: name });
  chrome.runtime.sendMessage({ action: "setActiveClient", clientId: id, clientName: name });
  closeDropdown();
  renderClientSelector();
  showToast(name ? `Client : ${name}` : "Client désactivé", "success");
}

function closeDropdown() {
  $("clientDropdown").classList.remove("show");
  $("clientSelector").classList.remove("open");
}

function initClientSelector() {
  var sel = $("clientSelector");
  sel.addEventListener("click", (e) => {
    if (e.target.closest(".client-option")) return;
    var isOpen = $("clientDropdown").classList.contains("show");
    if (isOpen) {
      closeDropdown();
    } else {
      $("clientDropdown").classList.add("show");
      sel.classList.add("open");
    }
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#clientSelector")) closeDropdown();
  });
}

// ──────────────────────────────────────────────
// LOGS
// ──────────────────────────────────────────────
function renderLogs(logs) {
  var el = $("logList");
  var badge = $("logsCount");
  badge.textContent = logs.length;

  if (!logs.length) {
    el.innerHTML =
      '<div class="empty-state"><div class="empty-icon">🎬</div><p>En attente de vos<br>commentaires YouTube...</p></div>';
    return;
  }

  el.innerHTML = "";
  logs.forEach((log, i) => {
    var item = document.createElement("div");
    var statusClass =
      log.success === true ? "success" : log.success === false ? "error" : "pending";
    item.className = `log-item ${statusClass}${i === 0 ? " new" : ""}`;

    var clientChip = log.clientName ? `<span class="log-client-chip">${log.clientName}</span>` : "";

    var statusText = log.success === true ? "✓ NocoDB" : `✗ ${log.error || "erreur"}`;
    var statusCls = log.success === true ? "ok" : "err";

    // Initiale de la chaîne pour le placeholder thumbnail
    var initial = (log.channel || "?").charAt(0).toUpperCase();

    // Miniature YouTube via img.youtube.com (pas d'API requise)
    var videoId = "";
    if (log.url) {
      var vidMatch = log.url.match(/[?&]v=([^&]+)/);
      if (vidMatch) videoId = vidMatch[1];
    }
    var thumbImg = videoId
      ? '<img class="log-thumb-img" src="https://img.youtube.com/vi/' +
        videoId +
        '/mqdefault.jpg" alt="">'
      : "";

    item.innerHTML =
      '<div class="log-thumb">' +
      '<div class="log-thumb-inner">' +
      '<span class="log-thumb-initial">' +
      initial +
      "</span>" +
      '<span class="log-thumb-play">▶</span>' +
      "</div>" +
      thumbImg +
      '<span class="log-thumb-status ' +
      statusCls +
      '">' +
      statusText +
      "</span>" +
      '<span class="log-thumb-time">' +
      timeAgo(log.timestamp) +
      "</span>" +
      "</div>" +
      '<div class="log-card-meta">' +
      '<div class="log-content">' +
      (log.content || "(vide)") +
      "</div>" +
      '<span class="log-channel">▶ ' +
      (log.channel || "?") +
      "</span>" +
      clientChip +
      "</div>";

    el.appendChild(item);
  });
}

// ──────────────────────────────────────────────
// STATS
// ──────────────────────────────────────────────
function renderStats(logs) {
  var now = Date.now();
  var thisMonth = logs.filter(
    (l) => now - new Date(l.timestamp).getTime() < 30 * 24 * 3600000,
  ).length;
  var errors = logs.filter((l) => l.success === false).length;

  $("statTotal").textContent = logs.length;
  $("statKeyword").textContent = "—"; // sera calculé côté NocoDB
  $("statMonth").textContent = thisMonth;
  $("statErrors").textContent = errors;

  // Top chaînes
  var channelCounts = {};
  logs.forEach((l) => {
    var ch = l.channel || "?";
    channelCounts[ch] = (channelCounts[ch] || 0) + 1;
  });
  var topChannels = Object.entries(channelCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  var cEl = $("channelStats");
  cEl.innerHTML = "";

  if (!topChannels.length) {
    cEl.innerHTML =
      '<div style="color:var(--text3);padding:7px 10px;font-size:11px">Aucune donnée</div>';
  } else {
    topChannels.forEach((entry) => {
      var item = document.createElement("div");
      item.className = "top-item";
      item.innerHTML =
        '<span class="top-item-name">▶ ' +
        entry[0] +
        '</span><span class="top-item-count red">' +
        entry[1] +
        "</span>";
      cEl.appendChild(item);
    });
  }
}

// ──────────────────────────────────────────────
// CONNEXION STATUS
// ──────────────────────────────────────────────
function updateConnBadge(ok) {
  var badge = $("connBadge");
  var label = $("connLabel");
  if (ok) {
    badge.className = "conn-pill on";
    label.textContent = "connecté";
  } else {
    badge.className = "conn-pill";
    label.textContent = "offline";
  }
}

// ──────────────────────────────────────────────
// CONFIG
// ──────────────────────────────────────────────
// Valeurs par défaut affichées dans le popup (même sans config stockée)
var POPUP_DEFAULTS = {
  keywords: ["shine"],
};

function loadConfig() {
  chrome.storage.local.get("airtableConfig", (data) => {
    var cfg = data.airtableConfig || {};
    $("keywords").value = (cfg.keywords?.length ? cfg.keywords : POPUP_DEFAULTS.keywords).join(
      ", ",
    );
  });
}

function saveConfig() {
  var cfg = {
    keywords: $("keywords")
      .value.split(",")
      .map((k) => k.trim())
      .filter(Boolean),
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
  chrome.storage.local.set({ airtableConfig: cfg }, () => {
    showAlert("alertBox", "✅ Configuration sauvegardée !", "success");
    chrome.runtime.sendMessage({ action: "reloadConfig" });
  });
}

function testConfig() {
  var btn = $("btnTest");
  var originalText = btn.textContent;
  btn.textContent = "⏳ Test…";
  btn.disabled = true;

  chrome.runtime.sendMessage({ action: "testConnection" }, (r) => {
    btn.textContent = originalText;
    btn.disabled = false;
    if (chrome.runtime.lastError) {
      showAlert("alertBox", `❌ ${chrome.runtime.lastError.message}`, "error");
      return;
    }
    if (r?.ok) {
      showAlert("alertBox", r.msg || "✅ Connexion NocoDB OK !", "success");
      updateConnBadge(true);
    } else {
      showAlert("alertBox", r?.msg || "❌ Connexion NocoDB échouée", "error");
    }
  });
}

function showAlert(id, msg, type) {
  var el = $(id);
  el.textContent = msg;
  el.className = `alert ${type} show`;
  setTimeout(() => {
    el.className = el.className.replace(" show", "");
  }, 3000);
}

// ──────────────────────────────────────────────
// CHARGEMENT GLOBAL
// ──────────────────────────────────────────────
function loadAll() {
  chrome.storage.local.get(["logs", "airtableConfig"], (data) => {
    var logs = data.logs || [];
    var _cfg = data.airtableConfig || {};

    renderLogs(logs);
    renderStats(logs);
    // Utilise la clé du storage OU la clé par défaut (toujours présente)
    updateConnBadge(true);
  });
}

// ──────────────────────────────────────────────
// EVENT LISTENERS
// ──────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
  chrome.runtime.sendMessage({ action: "popupOpened" });

  // Restaure la taille sauvegardée
  chrome.storage.local.get("popupSize", (data) => {
    if (data.popupSize) {
      document.body.style.width = `${data.popupSize.w}px`;
      document.body.style.height = `${data.popupSize.h}px`;
    }
  });

  // Mémorise la taille 400ms après chaque redimensionnement
  var _resizeTimer = null;
  new ResizeObserver(() => {
    clearTimeout(_resizeTimer);
    _resizeTimer = setTimeout(() => {
      chrome.storage.local.set({
        popupSize: {
          w: document.body.offsetWidth,
          h: document.body.offsetHeight,
        },
      });
    }, 400);
  }).observe(document.body);

  initTabs();
  initClientSelector();
  loadConfig();

  loadClients().then(() => {
    renderClientSelector();
    loadAll();
  });

  var btnRefresh = $("btnRefreshClients");
  if (btnRefresh) btnRefresh.addEventListener("click", refreshClients);

  $("btnSave").addEventListener("click", saveConfig);
  $("btnTest").addEventListener("click", testConfig);
  $("btnClear").addEventListener("click", () => {
    chrome.storage.local.set({ logs: [] }, () => {
      loadAll();
      showToast("Historique vidé", "success");
    });
  });

  // Rafraîchissement auto toutes les 10s
  setInterval(loadAll, 10000);

  // Bulles flottantes YouTube (déplacé depuis popup.html pour respecter CSP MV3)
  (() => {
    function rand(a, b) {
      return Math.random() * (b - a) + a;
    }
    function pick(arr) {
      return arr[Math.floor(Math.random() * arr.length)];
    }
    var EMOJIS = ["▶", "🎬", "📺", "🔴", "⭕"];
    var ANIMS = ["floatUp", "floatUpWiggle", "floatUpSway"];
    function spawnBubble() {
      var panel = document.getElementById("panel-logs");
      if (!panel?.classList.contains("active")) return;
      var size = Math.round(rand(18, 42));
      var x = rand(2, 88);
      var dur = rand(8, 18);
      var del = rand(0, 1);
      var el = document.createElement("div");
      el.className = "youtube-bubble";
      el.textContent = pick(EMOJIS);
      el.style.cssText = [
        "position:absolute",
        `left:${x}%`,
        "bottom:-50px",
        `font-size:${size}px`,
        "line-height:1",
        "pointer-events:none",
        "user-select:none",
        "z-index:1",
        "opacity:0",
        `animation-name:${pick(ANIMS)}`,
        `animation-duration:${dur.toFixed(1)}s`,
        `animation-delay:${del.toFixed(1)}s`,
        "animation-timing-function:ease-in-out",
        "animation-fill-mode:both",
      ].join(";");
      panel.appendChild(el);
      setTimeout(
        () => {
          el.remove();
        },
        (dur + del + 0.5) * 1000,
      );
    }
    function loop() {
      spawnBubble();
      setTimeout(loop, rand(1200, 2800));
    }
    setTimeout(loop, 300);
  })();
});
