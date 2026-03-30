// YouTube → Airtable Tracker - Content Script v2.0
// Détection via clic sur bouton Commenter + fallback MutationObserver
// Basé sur l'architecture Reddit Tracker (éprouvée)

(() => {
  const recentActions = [];
  const DEDUP_WINDOW_MS = 5000;

  // ─── Connexion persistante au background ────────────────────────────────────
  // Tant que ce port est ouvert, Chrome ne peut PAS tuer le Service Worker.
  // C'est la solution officielle pour MV3.

  var bgPort = null;
  var heartbeatTimer = null;

  function connectToBackground() {
    try {
      bgPort = chrome.runtime.connect({ name: "yt-tracker-keepalive" });

      // Heartbeat toutes les 20s → maintient le SW en vie
      heartbeatTimer = setInterval(() => {
        try {
          bgPort.postMessage({ action: "heartbeat" });
        } catch (_e) {
          clearInterval(heartbeatTimer);
        }
      }, 20000);

      // ← CRITIQUE : écouter les réponses du background (succès/erreur Airtable)
      bgPort.onMessage.addListener((msg) => {
        if (msg.action === "ack") {
          var res = msg.result || {};
          if (res.skipped) {
            console.log("[YT→Airtable] ⏭ Doublon ignoré (déjà enregistré)");
          } else if (res.success) {
            console.log(
              "[YT→Airtable] ✅ SAUVEGARDÉ dans Airtable ! ID:",
              res.recordId || "(inconnu)",
            );
          } else {
            console.error("[YT→Airtable] ❌ ERREUR Airtable:", res.error || "erreur inconnue");
          }
        }
      });

      bgPort.onDisconnect.addListener(() => {
        clearInterval(heartbeatTimer);
        bgPort = null;
        // Reconnecter après 500ms si le SW s'est éteint
        setTimeout(connectToBackground, 500);
      });

      console.log("[YT→Airtable] 🔌 Connecté au background");
    } catch (_e) {
      setTimeout(connectToBackground, 1000);
    }
  }
  connectToBackground();

  // ─── Utilitaires ───────────────────────────────────────────────────────────

  function getAccountName() {
    // Méthode 1 : avatar alt text (le plus fiable)
    var selectors = [
      "ytd-masthead #avatar-btn img",
      "button#avatar-btn img",
      "yt-img-shadow#avatar img",
      "#avatar-btn img",
    ];
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el?.alt) {
        var alt = el.alt.trim();
        if (alt.length > 1 && !isGenericAlt(alt)) return alt;
      }
    }
    // Méthode 2 : nom du compte dans le menu
    var nameEl = document.querySelector("#account-name, ytd-account-item-renderer #account-name");
    if (nameEl?.textContent) {
      var name = nameEl.textContent.trim();
      if (name.length > 1 && !isGenericAlt(name)) return name;
    }
    return "inconnu";
  }

  var GENERIC_ALTS = [
    "youtube",
    "image d'avatar",
    "avatar image",
    "profile photo",
    "photo de profil",
    "user avatar",
    "account",
    "compte",
    "profile picture",
    "",
  ];
  function isGenericAlt(alt) {
    return GENERIC_ALTS.some((g) => alt.toLowerCase() === g.toLowerCase());
  }

  function getChannel() {
    // Essayer ytInitialPlayerResponse d'abord (le plus fiable)
    try {
      var a = window.ytInitialPlayerResponse?.videoDetails
        ? window.ytInitialPlayerResponse.videoDetails.author
        : null;
      if (a && a.trim().length > 1) return a.trim();
    } catch (_e) {}

    var selectors = [
      "#owner ytd-channel-name yt-formatted-string a",
      "#owner #channel-name a",
      "ytd-video-owner-renderer ytd-channel-name yt-formatted-string a",
      "ytd-video-owner-renderer #channel-name a",
      "#owner ytd-channel-name yt-formatted-string",
      "ytd-video-owner-renderer ytd-channel-name yt-formatted-string",
    ];
    for (var i = 0; i < selectors.length; i++) {
      var t = document.querySelector(selectors[i])?.textContent;
      if (t && t.trim().length > 1) return t.trim();
    }
    return "";
  }

  function getVideoInfo() {
    var rawUrl = window.location.href;
    var match = rawUrl.match(/[?&]v=([^&]+)/);
    var url = match ? `https://www.youtube.com/watch?v=${match[1]}` : rawUrl.split("?")[0];

    var titleEl = document.querySelector(
      "h1.ytd-watch-metadata yt-formatted-string, h1.style-scope.ytd-watch-metadata, ytd-watch-metadata h1",
    );
    var title = titleEl
      ? titleEl.textContent.trim()
      : document.title.replace(/ - YouTube$/, "").trim();

    return { url: url, title: title };
  }

  function isDuplicate(content) {
    var now = Date.now();
    while (recentActions.length && now - recentActions[0].time > DEDUP_WINDOW_MS) {
      recentActions.shift();
    }
    var key = String(content).substring(0, 50);
    if (recentActions.find((a) => a.key === key)) return true;
    recentActions.push({ key: key, time: now });
    return false;
  }

  // Envoie un commentaire au background via sendMessage (réveille le SW si nécessaire)
  // Le port persistant sert UNIQUEMENT au keepalive — pas à la livraison des données.
  function sendWithRetry(msg, retriesLeft) {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        var err = chrome.runtime.lastError.message || "";
        if (retriesLeft > 0) {
          console.log(
            `[YT→Airtable] ⏳ Background occupé, réessai dans 1s... (${retriesLeft} restants)`,
          );
          setTimeout(() => {
            sendWithRetry(msg, retriesLeft - 1);
          }, 1000);
        } else {
          console.error("[YT→Airtable] ❌ Échec définitif:", err);
        }
        return;
      }
      // Réponse reçue du background
      var res = response || {};
      if (res.skipped) {
        console.log("[YT→Airtable] ⏭ Doublon ignoré (déjà enregistré)");
      } else if (res.success) {
        console.log("[YT→Airtable] ✅ SAUVEGARDÉ dans Airtable ! ID:", res.recordId || "(inconnu)");
      } else if (res.error) {
        console.error("[YT→Airtable] ❌ ERREUR Airtable:", res.error);
      }
    });
  }

  function dispatch(content, channelOverride, infoOverride) {
    if (!content || String(content).trim().length < 2) return;
    if (isDuplicate(content)) return;

    var info = infoOverride || getVideoInfo();
    var channel = channelOverride !== undefined ? channelOverride : getChannel();
    var account = getAccountName();

    var data = {
      account: account,
      channel: channel,
      type: "commentaire",
      content: String(content).substring(0, 10000),
      url: info.url,
      title: info.title,
      timestamp: new Date().toISOString(),
    };

    console.log("[YT→Airtable] ✅ Commentaire détecté:", data);
    sendWithRetry({ action: "log_youtube_action", data: data }, 5);
  }

  // ─── MÉTHODE 1 : Détection via clic sur le bouton Commenter ────────────────
  // C'est la méthode principale — identique au pattern Reddit qui fonctionne.
  // On capture le texte AVANT que YouTube vide l'éditeur.

  document.addEventListener(
    "click",
    (e) => {
      var btn = e.target.closest(
        "button, ytd-button-renderer, yt-button-shape, tp-yt-paper-button",
      );
      if (!btn) return;

      var ariaLabel = (btn.getAttribute("aria-label") || "").toLowerCase();
      var btnText = (btn.textContent || "").trim().toLowerCase();
      var btnId = (btn.id || "").toLowerCase();

      // Vérifier si c'est un bouton de soumission de commentaire
      var isSubmit =
        ariaLabel.includes("comment") ||
        ariaLabel.includes("envoyer") ||
        ariaLabel.includes("submit") ||
        ariaLabel.includes("reply") ||
        ariaLabel.includes("répondre") ||
        btnText === "comment" ||
        btnText === "reply" ||
        btnText === "commenter" ||
        btnText === "répondre" ||
        btnId === "submit-button";

      if (!isSubmit) return;

      // Trouver l'éditeur de commentaire le plus proche
      // YouTube utilise un contenteditable div avec l'id "contenteditable-root"
      var form = btn.closest(
        "ytd-commentbox, ytd-comment-simplebox-renderer, #comment-dialog, tp-yt-paper-dialog, ytd-comment-replies-renderer, ytd-comment-thread-renderer",
      );
      var editor = null;

      if (form) {
        editor = form.querySelector(
          '#contenteditable-root[contenteditable="true"], [contenteditable="true"]',
        );
      }
      if (!editor) {
        // Fallback : chercher l'éditeur actif dans la page
        editor = document.querySelector('#contenteditable-root[contenteditable="true"]');
      }
      if (!editor) return;

      var content = (editor.textContent || editor.innerText || "").trim();
      if (content.length < 2) return;

      console.log(
        "[YT→Airtable] 🖱️ Bouton Commenter cliqué, texte capturé:",
        content.substring(0, 60),
      );

      // Capturer channel + info MAINTENANT (avant que YouTube change l'état du DOM)
      var capturedChannel = getChannel();
      var capturedInfo = getVideoInfo();
      setTimeout(() => {
        dispatch(content, capturedChannel, capturedInfo);
      }, 2500);
    },
    true,
  ); // capture phase pour intercepter avant YouTube

  // ─── MÉTHODE 2 : Fallback MutationObserver ────────────────────────────────
  // Si la méthode 1 rate, on détecte quand un nouveau commentaire
  // apparaît dans le DOM avec le nom de l'utilisateur connecté.

  var commentsObserver = null;

  function watchNewComments() {
    if (commentsObserver) {
      commentsObserver.disconnect();
      commentsObserver = null;
    }

    commentsObserver = new MutationObserver((mutations) => {
      for (var m = 0; m < mutations.length; m++) {
        var nodes = mutations[m].addedNodes;
        for (var n = 0; n < nodes.length; n++) {
          var node = nodes[n];
          if (node.nodeType !== 1) continue;

          var isThread =
            node.tagName === "YTD-COMMENT-THREAD-RENDERER" ||
            node.querySelector?.("ytd-comment-thread-renderer");
          // Détecter aussi les réponses (ytd-comment-renderer dans un thread existant)
          var isReply =
            node.tagName === "YTD-COMMENT-RENDERER" &&
            node.closest &&
            node.closest("ytd-comment-replies-renderer");
          if (!isThread && !isReply) continue;

          var contentEl = node.querySelector(
            "#content-text.ytd-comment-renderer, ytd-comment-renderer #content-text, #content-text",
          );
          var content = contentEl ? contentEl.textContent.trim() : "";
          if (!content || content.length < 2) continue;

          // Vérifier que c'est bien notre commentaire
          var authorEl = node.querySelector("#author-text span, #author-text");
          var authorName = authorEl ? authorEl.textContent.trim() : "";
          var myName = getAccountName();
          if (myName && myName !== "inconnu" && authorName && authorName !== myName) continue;

          console.log(
            `[YT→Airtable] 👁️ DOM fallback : ${isReply ? "réponse" : "commentaire"} détecté`,
          );
          dispatch(content);
        }
      }
    });

    function startObserving() {
      var target = document.querySelector("#comments, ytd-comments, #sections");
      if (target) {
        commentsObserver.observe(target, { childList: true, subtree: true });
        console.log("[YT→Airtable] MutationObserver actif sur #comments");
      } else {
        setTimeout(startObserving, 3000);
      }
    }
    startObserving();
  }

  // ─── Navigation SPA YouTube ────────────────────────────────────────────────
  // YouTube ne recharge pas la page quand on navigue entre vidéos.

  var lastHref = location.href;
  var navObserver = new MutationObserver(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      // Reset dedup quand on change de vidéo
      recentActions.length = 0;
      setTimeout(watchNewComments, 2500);
    }
  });
  navObserver.observe(document.body, { childList: true, subtree: false });

  // ─── Messages depuis le popup ─────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === "get_page_info") {
      var info = getVideoInfo();
      sendResponse({
        account: getAccountName(),
        channel: getChannel(),
        url: info.url,
        title: info.title,
      });
    }
    if (msg.action === "test_detection") {
      dispatch(`[TEST] Détection manuelle - ${new Date().toLocaleTimeString()}`);
      sendResponse({ ok: true });
    }
  });

  // ─── Démarrage ─────────────────────────────────────────────────────────────
  watchNewComments();
  console.log("[YT→Airtable] v2.0 prêt sur", window.location.hostname);
})();
