// ═══════════════════════════════════════════════════════════
//  YouTube → Airtable Tracker  |  inject.js  v1.0.0
//  Ce script tourne dans le MONDE PRINCIPAL de la page
//  (world: "MAIN" dans manifest.json)
//  Il peut donc intercepter les vrais fetch() et XHR de YouTube.
//  Il envoie le texte du commentaire à content.js via postMessage.
// ═══════════════════════════════════════════════════════════

(() => {
  // ─── Extraire le texte du commentaire depuis le body JSON ──
  function extractCommentText(body) {
    if (!body) return "";

    // Chemin 1 : runs (richtext YouTube)
    const runs =
      body?.commentSegments ||
      body?.createCommentParams?.text?.runs ||
      body?.params?.createCommentParams?.text?.runs ||
      body?.richText?.runs ||
      body?.commentCreateParams?.createCommentParams?.text?.runs;

    if (runs && Array.isArray(runs)) {
      const text = runs
        .map((r) => r.text || "")
        .join("")
        .trim();
      if (text) return text;
    }

    // Chemin 2 : commentText direct
    const simple =
      body?.commentText ||
      body?.createCommentParams?.commentText ||
      body?.params?.commentText ||
      body?.commentCreateParams?.commentText;
    if (simple && typeof simple === "string") return simple.trim();

    // Chemin 3 : recherche récursive dans le JSON (fallback fiable)
    try {
      const str = JSON.stringify(body);

      const m1 = str.match(/"commentText"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      if (m1) return m1[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();

      const m2 = str.match(/"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      if (m2) return m2[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
    } catch {}

    return "";
  }

  // ─── Signaler la détection à content.js ───────────────────
  function notifyComment(content) {
    if (!content || content.length < 2) return;
    window.postMessage(
      {
        source: "YT_TRACKER_INJECT",
        type: "COMMENT_DETECTED",
        content,
      },
      "*",
    );
  }

  // ─── Intercepter fetch() ──────────────────────────────────
  let _fetchCallCount = 0;
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
    const isComment = url.includes("create_comment") || url.includes("create_comment_reply");

    // DEBUG : log les 5 premières requêtes YouTube pour vérifier que le patch fonctionne
    _fetchCallCount++;
    if (_fetchCallCount <= 5 || isComment) {
      console.log(`[YTTracker-inject] fetch #${_fetchCallCount}:`, url.substring(0, 80));
    }

    const response = await originalFetch.apply(this, args);

    if (isComment) {
      console.log(
        "[YTTracker-inject] 🎯 Requête commentaire interceptée ! Status:",
        response.status,
        "| URL:",
        url.split("/").pop(),
      );
      // 200 OK suffit — pas besoin de vérifier le contenu de la réponse
      if (response.status >= 200 && response.status < 300) {
        try {
          const raw = args[1]?.body;
          const body = typeof raw === "string" ? JSON.parse(raw) : raw;
          const text = extractCommentText(body);
          if (text) {
            console.log("[YTTracker-inject] 🌐 fetch commentaire extrait :", text.substring(0, 60));
            notifyComment(text);
          } else {
            // Logguer le body brut pour diagnostiquer l'extraction
            console.warn(
              "[YTTracker-inject] ⚠️ Texte non extrait. Body brut:",
              JSON.stringify(args[1]?.body)?.substring(0, 200),
            );
          }
        } catch (e) {
          console.error("[YTTracker-inject] ❌ Erreur extraction:", e.message);
        }
      }
    }

    return response;
  };

  // ─── Intercepter XMLHttpRequest ───────────────────────────
  const OriginalXHR = window.XMLHttpRequest;
  function PatchedXHR() {
    const xhr = new OriginalXHR();
    let reqUrl = "";
    let reqBody = "";

    const origOpen = xhr.open.bind(xhr);
    xhr.open = (method, url, ...rest) => {
      reqUrl = url || "";
      return origOpen(method, url, ...rest);
    };

    const origSend = xhr.send.bind(xhr);
    xhr.send = (body) => {
      const isComment =
        reqUrl.includes("create_comment") || reqUrl.includes("create_comment_reply");
      if (isComment) {
        reqBody = body || "";
        xhr.addEventListener("load", () => {
          console.log("[YTTracker-inject] 🎯 XHR commentaire intercepté ! Status:", xhr.status);
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const raw = typeof reqBody === "string" ? JSON.parse(reqBody) : reqBody;
              const text = extractCommentText(raw);
              if (text) {
                console.log(
                  "[YTTracker-inject] 🌐 XHR commentaire extrait :",
                  text.substring(0, 60),
                );
                notifyComment(text);
              } else {
                console.warn(
                  "[YTTracker-inject] ⚠️ XHR texte non extrait. Body brut:",
                  JSON.stringify(reqBody)?.substring(0, 200),
                );
              }
            } catch (e) {
              console.error("[YTTracker-inject] ❌ Erreur XHR extraction:", e.message);
            }
          }
        });
      }
      return origSend(body);
    };

    return xhr;
  }
  PatchedXHR.prototype = OriginalXHR.prototype;
  window.XMLHttpRequest = PatchedXHR;

  console.log(
    "[YTTracker] inject.js v1.0 ✅ actif (MAIN world — interception réseau opérationnelle)",
  );
})();
