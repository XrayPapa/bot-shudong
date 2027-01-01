(() => {
  "use strict";

  const PUBLIC_KEY_B64 =
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE0yASCVhvXc1v9cMQcqQGsMIQG9DYaJGjAFQQ+7XH30E2BpB7Kh9w7JYdn/i3SRKYny3bS8OJ6hvo/uis+GAEBg==";
  const MAX_CHARS = 50;
  const MIN_SUBMIT_SECONDS = 12;
  // 正式模式：必须持有 Bot 签发的 ECDSA 短期票据才能进入。
  const TICKET_BYPASS = false;

  const tg = window.Telegram && window.Telegram.WebApp
    ? window.Telegram.WebApp
    : null;
  // WebView 中 initData 可能因客户端版本为空；platform 是 Telegram 环境最稳定的标志。
  const inTelegram = Boolean(tg && tg.platform && tg.platform !== "unknown");

  const $ = (id) => document.getElementById(id);
  const els = {
    body: document.body,
    loading: $("loadingScreen"),
    gate: $("gateScreen"),
    gateTitle: $("gateTitle"),
    gateReason: $("gateReason"),
    gateSteps: $("gateSteps"),
    gateCloseBtn: $("gateCloseBtn"),
    app: $("app"),
    scene: $("scene"),
    xpid: $("xpidText"),
    nickname: $("nicknameText"),
    level: $("levelText"),
    patLabel: $("patLabel"),
    identityPat: $("identityPat"),
    postNo: $("postNoText"),
    expiryBox: $("expiryBox"),
    expiryText: $("expiryText"),
    patCore: $("patCore"),
    composer: $("composer"),
    noteInput: $("noteInput"),
    messageBoard: $("messageBoard"),
    charCount: $("charCount"),
    igniteButton: $("igniteButton"),
    igniteText: $("igniteButtonText"),
    success: $("successScreen"),
    successCountdown: $("successCountdown"),
    sendFireflyBtn: $("sendFireflyBtn"),
    sentGate: $("sentGate"),
    sentCloseBtn: $("sentCloseBtn"),
    toast: $("toast"),
    previewRibbon: $("previewRibbon"),
    canvas: $("fxCanvas"),
  };

  const state = {
    profile: null,
    ticket: null,
    preview: false,
    expiresAt: 0,
    submitting: false,
    successAt: 0,
    sent: false,
    countdownTimer: null,
    toastTimer: null,
  };

  function readTelegramUser() {
    const direct = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
    if (direct) return direct;

    const sources = [];
    if (tg && tg.initData) sources.push(tg.initData);
    try {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const hashData = hash.get("tgWebAppData");
      if (hashData) sources.push(decodeURIComponent(hashData));
    } catch (_) {
      // Some Telegram clients do not expose URL hash data.
    }

    for (const source of sources) {
      try {
        const raw = new URLSearchParams(source).get("user");
        if (raw) return JSON.parse(raw);
      } catch (_) {
        // Continue to the signed-ticket fallback.
      }
    }
    return null;
  }

  function base64ToBytes(value) {
    const binary = window.atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function base64UrlToBytes(value) {
    const normalized = String(value || "")
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
    return base64ToBytes(normalized + padding);
  }

  async function verifyTicket(ticket) {
    try {
      if (!inTelegram) {
        return { ok: false, reason: "not_telegram" };
      }
      const [payloadPart, signaturePart] = String(ticket || "").split(".");
      if (!payloadPart || !signaturePart || !window.crypto?.subtle) {
        return { ok: false, reason: "crypto_unavailable" };
      }
      const payloadBytes = base64UrlToBytes(payloadPart);
      const signature = base64UrlToBytes(signaturePart);
      const publicKey = await window.crypto.subtle.importKey(
        "spki",
        base64ToBytes(PUBLIC_KEY_B64),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
      const valid = await window.crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        publicKey,
        signature,
        payloadBytes
      );
      if (!valid) return { ok: false, reason: "signature_invalid" };

      const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
      const nowSeconds = Math.floor(Date.now() / 1000);
      if (!payload || payload.v !== 1 || payload.scope !== "shudong_note") {
        return { ok: false, reason: "invalid_payload" };
      }
      if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds) {
        return { ok: false, reason: "expired" };
      }
      if (!Number.isFinite(payload.iat) || payload.iat > nowSeconds + 300) {
        return { ok: false, reason: "invalid_payload" };
      }
      if (!/^\d{4}$/.test(String(payload.xpid || ""))) {
        return { ok: false, reason: "invalid_payload" };
      }
      if (!Number.isInteger(payload.lv) || payload.lv < 1 || payload.lv > 3) {
        return { ok: false, reason: "invalid_payload" };
      }
      if (!/^SD-\d+$/.test(String(payload.post_no || ""))) {
        return { ok: false, reason: "invalid_payload" };
      }
      if (!payload.sid || String(payload.sid).length < 8) {
        return { ok: false, reason: "invalid_payload" };
      }

      const telegramUser = readTelegramUser();
      if (telegramUser && Number(payload.uid) !== Number(telegramUser.id)) {
        return { ok: false, reason: "wrong_user" };
      }
      return {
        ok: true,
        profile: {
          uid: Number(payload.uid),
          xpid: String(payload.xpid).padStart(4, "0"),
          lv: Number(payload.lv),
          pat: Boolean(payload.pat),
          name: String(payload.name || "").slice(0, 32) || "树洞旅人",
          postNo: String(payload.post_no),
          sessionId: String(payload.sid),
          exp: Number(payload.exp),
        },
      };
    } catch (error) {
      console.warn("树洞票据校验失败", error);
      return { ok: false, reason: "signature_invalid" };
    }
  }

  function previewProfile() {
    if (!TICKET_BYPASS) return null;
    const query = new URLSearchParams(window.location.search);
    const xpid = String(query.get("xpid") || "1042").replace(/\D/g, "").slice(-4).padStart(4, "0");
    const lv = Math.min(3, Math.max(1, Number(query.get("lv") || 3) || 3));
    const postNo = /^SD-\d+$/.test(query.get("post") || "")
      ? query.get("post")
      : "SD-42";
    return {
      uid: 0,
      xpid,
      lv,
      pat: query.get("pat") !== "0",
      name: String(query.get("name") || "夜行旅人").slice(0, 32),
      postNo,
      sessionId: "preview-session",
      exp: Math.floor(Date.now() / 1000) + 1800,
    };
  }

  function initializeTelegramViewport() {
    if (!inTelegram || !tg) return;
    try {
      tg.ready();
      tg.expand();
      tg.setHeaderColor?.("#02050a");
      tg.setBackgroundColor?.("#02050a");
      tg.setBottomBarColor?.("#010307");
      tg.disableVerticalSwipes?.();
    } catch (_) {
      // Continue with browser viewport fallback.
    }

    const sync = () => {
      const safe = tg.safeAreaInset || {};
      const content = tg.contentSafeAreaInset || {};
      const platform = String(tg.platform || "");
      const mobile = ["android", "ios", "ipados"].includes(platform);
      const fallbackTop = tg.isFullscreen && mobile
        ? (platform === "android" ? 32 : 48)
        : 0;
      const set = (name, value) => {
        document.documentElement.style.setProperty(name, `${Math.max(0, Number(value) || 0)}px`);
      };
      set("--safe-top", Math.max(
        Number(safe.top) || 0,
        Number(content.top) || 0,
        fallbackTop
      ));
      set("--safe-right", Math.max(Number(safe.right) || 0, Number(content.right) || 0));
      set("--safe-bottom", Math.max(Number(safe.bottom) || 0, Number(content.bottom) || 0));
      set("--safe-left", Math.max(Number(safe.left) || 0, Number(content.left) || 0));
      const height = Math.min(
        Number(window.innerHeight) || 0,
        Number(window.visualViewport?.height) || Number(window.innerHeight) || 0
      );
      document.documentElement.style.setProperty("--app-height", `${height}px`);
      document.body.classList.toggle("is-fullscreen", Boolean(tg.isFullscreen));
      resizeCanvas();
    };

    let fullscreenPending = false;
    const requestImmersiveMode = () => {
      if (!inTelegram || !tg || tg.isFullscreen || fullscreenPending) return;
      try {
        const supported =
          typeof tg.requestFullscreen === "function"
          && (!tg.isVersionAtLeast || tg.isVersionAtLeast("8.0"));
        if (!supported) {
          tg.expand();
          return;
        }
        fullscreenPending = true;
        const result = tg.requestFullscreen();
        if (result && typeof result.then === "function") {
          result
            .then(() => {
              fullscreenPending = false;
              sync();
              window.setTimeout(sync, 120);
            })
            .catch(() => {
              fullscreenPending = false;
              tg.expand();
              sync();
            });
        } else {
          fullscreenPending = false;
          sync();
          window.setTimeout(sync, 120);
        }
      } catch (_) {
        fullscreenPending = false;
        tg.expand();
        sync();
      }
    };

    sync();
    requestImmersiveMode();
    document.addEventListener("pointerdown", requestImmersiveMode, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    window.visualViewport?.addEventListener("resize", sync);
    tg.onEvent?.("viewportChanged", sync);
    tg.onEvent?.("safeAreaChanged", sync);
    tg.onEvent?.("contentSafeAreaChanged", sync);
    tg.onEvent?.("fullscreenChanged", sync);
    tg.onEvent?.("fullscreenFailed", () => {
      fullscreenPending = false;
      tg.expand();
      sync();
    });
  }

  const gateCopy = {
    expired() {
      return {
        title: "微光已经熄灭",
        reason: "迷途者的声音越来越远，树洞重新陷入黑暗。本次 30 分钟留言授权已经失效。",
        steps: [
          "返回游戏主群",
          "打开树洞话题并找到原树洞",
          "重新点击「树洞留言」获取授权",
        ],
      };
    },
    missing() {
      return {
        title: "没有收到树洞票据",
        reason: "当前页面没有 Bot 签发的一次性留言授权，无法操作。",
        steps: [
          "返回游戏主群",
          "点击开启留言的树洞下方「树洞留言」",
          "在 Bot 私信中完成确认并重新进入",
        ],
      };
    },
    wrong_user() {
      return {
        title: "这束萤火不属于当前账号",
        reason: "票据绑定的 Telegram 账号与当前打开 Mini App 的账号不一致。",
        steps: ["关闭当前页面", "使用收到授权的账号重新点击 Bot 键盘按钮"],
      };
    },
    crypto_unavailable() {
      return {
        title: "当前客户端无法校验票据",
        reason: "Telegram 客户端没有提供安全签名校验能力，请升级后重试。",
        steps: ["升级 Telegram", "返回 Bot 重新获取树洞留言授权"],
      };
    },
    not_telegram() {
      return {
        title: "请从 Telegram 内打开",
        reason: "当前页面没有 Telegram Mini App 身份数据，不能把留言交回 Bot。",
        steps: [
          "关闭当前页面",
          "回到与 XrayPapaGame_bot 的私聊",
          "点击 Bot 键盘上的「🌱 点亮一簇萤火」重新进入",
        ],
      };
    },
    default() {
      return {
        title: "树洞门禁没有打开",
        reason: "票据无效、已使用，或与当前树洞不匹配。",
        steps: [
          "返回游戏主群",
          "重新点击原树洞的「树洞留言」",
          "完成 Bot 确认后重新进入",
        ],
      };
    },
  };

  function showGate(reason, titleOverride) {
    const copy = (gateCopy[reason] || gateCopy.default)();
    els.gateTitle.textContent = titleOverride || copy.title;
    els.gateReason.textContent = copy.reason;
    els.gateSteps.replaceChildren(
      ...copy.steps.map((text, index) => {
        const row = document.createElement("div");
        const number = document.createElement("b");
        const label = document.createElement("span");
        number.textContent = String(index + 1).padStart(2, "0");
        label.textContent = text;
        row.append(number, label);
        return row;
      })
    );
    els.loading.hidden = true;
    els.app.hidden = true;
    els.success.hidden = true;
    els.sentGate.hidden = true;
    els.gate.hidden = false;
  }

  function showToast(message, duration = 2200) {
    window.clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add("is-visible");
    state.toastTimer = window.setTimeout(
      () => els.toast.classList.remove("is-visible"),
      duration
    );
  }

  function populateProfile(profile) {
    els.xpid.textContent = `XP-${profile.xpid}`;
    els.nickname.textContent = profile.name;
    els.level.textContent = `LV${profile.lv}`;
    els.patLabel.textContent = profile.pat ? "✪ 永恒者" : "普通玩家";
    els.identityPat.hidden = !profile.pat;
    els.postNo.textContent = profile.postNo;
    els.app.classList.toggle("is-pat", profile.pat);
  }

  function showApp(profile) {
    state.profile = profile;
    state.expiresAt = profile.exp;
    populateProfile(profile);
    els.loading.hidden = true;
    els.gate.hidden = true;
    els.app.hidden = false;
    els.body.classList.remove("is-loading");
    startClock();
    startParticleField();
  }

  function codePoints(text) {
    return Array.from(String(text || ""));
  }

  function trimmedContent() {
    return els.noteInput.value.replace(/\r/g, "").trim();
  }

  function refreshComposer() {
    const chars = codePoints(els.noteInput.value);
    if (chars.length > MAX_CHARS) {
      els.noteInput.value = chars.slice(0, MAX_CHARS).join("");
    }
    const count = codePoints(els.noteInput.value).length;
    els.charCount.textContent = String(count);
    const remaining = state.expiresAt - Math.floor(Date.now() / 1000);
    const canSend =
      !state.submitting &&
      count > 0 &&
      trimmedContent().length > 0 &&
      remaining >= MIN_SUBMIT_SECONDS;
    els.igniteButton.disabled = !canSend;
  }

  function formatRemaining(seconds) {
    const safe = Math.max(0, Math.floor(seconds));
    const minutes = Math.floor(safe / 60);
    const rest = safe % 60;
    return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }

  function startClock() {
    window.clearInterval(state.countdownTimer);
    const tick = () => {
      const now = Math.floor(Date.now() / 1000);
      const remaining = state.expiresAt - now;
      if (state.successAt) {
        els.successCountdown.textContent = "萤火已经准备好，点击按钮交回 Bot";
        return;
      }
      els.expiryText.textContent = formatRemaining(remaining);
      els.expiryBox.classList.toggle("is-ending", remaining <= 120);
      if (remaining <= 0 && !state.submitting && !state.sent) {
        window.clearInterval(state.countdownTimer);
        showGate("expired");
        return;
      }
      refreshComposer();
    };
    tick();
    state.countdownTimer = window.setInterval(tick, 500);
  }

  function buildPayload(content) {
    return {
      type: "shudong_firefly_note",
      version: 1,
      ticket: state.ticket,
      post_no: state.profile.postNo,
      session_id: state.profile.sessionId,
      content,
    };
  }

  function utf8Size(value) {
    return new TextEncoder().encode(value).length;
  }

  function showSentGate(preview = false) {
    els.success.hidden = true;
    els.app.hidden = true;
    els.sentGate.hidden = false;
    if (preview) {
      els.sentGate.querySelector("h1").textContent = "预览动画已经完成";
      els.sentGate.querySelectorAll("p")[0].textContent =
        "当前是界面预览模式，没有向 Bot 发送任何数据。";
      els.sentGate.querySelector(".sent-note").textContent =
        "正式版本会在动画结束后等待你点击「把萤火交回 Bot」。";
    }
  }

  function finishSending() {
    if (state.sent) return;
    if (state.preview) {
      state.sent = true;
      window.clearInterval(state.countdownTimer);
      showSentGate(true);
      return;
    }
    if (!inTelegram || !tg || typeof tg.sendData !== "function") {
      showGate("not_telegram");
      return;
    }
    const content = trimmedContent();
    const payload = JSON.stringify(buildPayload(content));
    if (utf8Size(payload) > 4096) {
      showGate("default", "留言无法交回 Bot");
      return;
    }
    state.sent = true;
    window.clearInterval(state.countdownTimer);
    els.sendFireflyBtn.disabled = true;
    try {
      tg.disableClosingConfirmation?.();
      tg.sendData(payload);
      showSentGate(false);
    } catch (error) {
      console.error("sendData failed", error);
      state.sent = false;
      els.sendFireflyBtn.disabled = false;
      els.successCountdown.textContent = "交回失败，请再点击一次";
      tg.enableClosingConfirmation?.();
      showToast("留言交回失败，请重试");
    }
  }

  function beginIgnite() {
    if (state.submitting) return;
    const content = trimmedContent();
    const chars = codePoints(content);
    if (!chars.length || chars.length > MAX_CHARS) {
      showToast("请填写 1～50 个字符");
      return;
    }
    const remaining = state.expiresAt - Math.floor(Date.now() / 1000);
    if (remaining < MIN_SUBMIT_SECONDS) {
      showToast("授权即将到期，请返回树洞重新获取");
      return;
    }

    state.submitting = true;
    els.noteInput.disabled = true;
    els.igniteButton.disabled = true;
    els.igniteButton.classList.add("is-sending");
    els.igniteText.textContent = "正在点亮萤火";
    try {
      tg?.enableClosingConfirmation?.();
    } catch (_) {
      // Older clients may not support closing confirmation.
    }

    // 先收起系统键盘并回到整页视图；随后两帧再测量文字与徽章位置。
    els.noteInput.blur();
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    window.setTimeout(() => {
      if (state.submitting && !state.successAt) {
        window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      }
    }, 320);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        startTextIgnition(() => {
          els.success.hidden = false;
          requestAnimationFrame(() => els.success.classList.add("is-visible"));
          state.successAt = performance.now();
          els.sendFireflyBtn.disabled = false;
          els.successCountdown.textContent = "萤火已经准备好，点击按钮交回 Bot";
        });
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Canvas: ambient PAT fireflies + text-to-PAT gathering + branch burst.
  // ---------------------------------------------------------------------------
  const canvas = els.canvas;
  const context = canvas.getContext("2d");
  let viewportWidth = window.innerWidth;
  let viewportHeight = window.innerHeight;
  let canvasDpr = Math.min(2, window.devicePixelRatio || 1);
  let particleFrame = 0;
  let lastAmbientEmit = 0;
  const ambientParticles = [];
  const gatherParticles = [];
  const burstParticles = [];
  let lastBadgeCenter = { x: window.innerWidth / 2, y: window.innerHeight * .45 };
  let ignitionStart = 0;
  let ignitionBurstAt = 0;
  let ignitionBurstPlayed = false;
  let ignitionDone = null;
  let ignitionMirror = null;
  const branchNodes = Array.from(document.querySelectorAll(".branch-point"));

  function resizeCanvas() {
    viewportWidth = window.innerWidth;
    viewportHeight = window.innerHeight;
    canvasDpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(viewportWidth * canvasDpr);
    canvas.height = Math.round(viewportHeight * canvasDpr);
    canvas.style.width = `${viewportWidth}px`;
    canvas.style.height = `${viewportHeight}px`;
    context.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
  }

  function centerOfRect(rect) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function centerOf(element) {
    return centerOfRect(element.getBoundingClientRect());
  }

  function branchTargets() {
    const defaults = [
      { x: viewportWidth * .2, y: viewportHeight * .35 },
      { x: viewportWidth * .77, y: viewportHeight * .28 },
      { x: viewportWidth * .48, y: viewportHeight * .4 },
      { x: viewportWidth * .86, y: viewportHeight * .68 },
    ];
    if (!branchNodes.length) return defaults;
    return branchNodes.map(centerOf);
  }

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function bezier(start, control, end, t) {
    const u = 1 - t;
    return {
      x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
      y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
    };
  }

  function makeControlWithSide(start, end, bend = 90, side = 1) {
    const midX = (start.x + end.x) / 2;
    const midY = (start.y + end.y) / 2;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy) || 1;
    return {
      x: midX - (dy / length) * bend * side,
      y: midY + (dx / length) * bend * side,
    };
  }

  function emitAmbient(now) {
    if (!state.profile || els.app.hidden || !els.patCore.offsetParent) return;
    if (now - lastAmbientEmit < randomBetween(130, 320)) return;
    lastAmbientEmit = now;
    const badgeRect = els.patCore.getBoundingClientRect();
    if (badgeRect.width <= 0) return;
    const targets = branchTargets();
    const targetIndex = Math.floor(Math.random() * targets.length);
    ambientParticles.push({
      startAngle: randomBetween(0, Math.PI * 2),
      startRadiusFactor: randomBetween(.43, .68),
      targetIndex,
      targetOffset: {
        x: randomBetween(-28, 28),
        y: randomBetween(-20, 20),
      },
      bend: randomBetween(55, 130),
      side: Math.random() < .5 ? -1 : 1,
      born: now,
      duration: randomBetween(3200, 6800),
      size: randomBetween(.9, 2.1),
      alpha: randomBetween(.32, .82),
    });
  }

  function beginParticleFrame(badgeRect) {
    context.save();
    if (badgeRect.width <= 0) return;
    const center = centerOfRect(badgeRect);
    const radius = badgeRect.width * .339;
    context.beginPath();
    context.rect(0, 0, viewportWidth, viewportHeight);
    context.moveTo(center.x + radius, center.y);
    context.arc(center.x, center.y, radius, 0, Math.PI * 2, true);
    // 挖掉徽章实体圆面：粒子经过这里会被遮住，看起来从徽章背后穿过。
    context.clip("evenodd");
  }

  function drawGlowDot(x, y, radius, alpha, color = "128,220,255") {
    const glowRadius = Math.max(3.2, radius * 4.1);
    const gradient = context.createRadialGradient(x, y, 0, x, y, glowRadius);
    gradient.addColorStop(0, `rgba(255,255,255,${Math.min(1, alpha * 1.18)})`);
    gradient.addColorStop(.2, `rgba(${color},${alpha})`);
    gradient.addColorStop(.58, `rgba(125,107,255,${alpha * .52})`);
    gradient.addColorStop(1, "rgba(80,126,255,0)");
    context.beginPath();
    context.fillStyle = gradient;
    context.arc(x, y, glowRadius, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.fillStyle = `rgba(255,255,255,${Math.min(1, alpha * 1.05)})`;
    context.arc(x, y, Math.max(.45, radius * .58), 0, Math.PI * 2);
    context.fill();
  }

  function tickParticles(now) {
    particleFrame = requestAnimationFrame(tickParticles);
    context.clearRect(0, 0, viewportWidth, viewportHeight);
    const badgeRect = els.patCore.getBoundingClientRect();
    const badgeWidth = badgeRect.width;
    if (badgeWidth > 0) {
      lastBadgeCenter = centerOfRect(badgeRect);
    }
    const badgeCenter = badgeWidth > 0 ? centerOfRect(badgeRect) : lastBadgeCenter;
    const branchPoints = branchTargets();
    const boardRect = els.messageBoard.getBoundingClientRect();
    emitAmbient(now);

    beginParticleFrame(badgeRect);

    for (let index = ambientParticles.length - 1; index >= 0; index -= 1) {
      const particle = ambientParticles[index];
      const progress = (now - particle.born) / particle.duration;
      if (progress >= 1) {
        ambientParticles.splice(index, 1);
        continue;
      }
      const start = {
        x: badgeCenter.x
          + Math.cos(particle.startAngle) * badgeWidth * particle.startRadiusFactor,
        y: badgeCenter.y
          + Math.sin(particle.startAngle) * badgeWidth * particle.startRadiusFactor,
      };
      const target = branchPoints[particle.targetIndex % branchPoints.length];
      const end = {
        x: target.x + particle.targetOffset.x,
        y: target.y + particle.targetOffset.y,
      };
      const control = makeControlWithSide(
        start, end, particle.bend, particle.side
      );
      const point = bezier(start, control, end, progress);
      const shimmer = .68 + .32 * Math.sin(now * .006 + index);
      const alpha = Math.sin(Math.PI * progress) * particle.alpha * shimmer;
      if (
        particle.previous
        && progress > .012
        && Math.hypot(
          point.x - particle.previous.x,
          point.y - particle.previous.y
        ) < 28
      ) {
        context.beginPath();
        context.moveTo(particle.previous.x, particle.previous.y);
        context.lineTo(point.x, point.y);
        context.strokeStyle = `rgba(147,128,255,${Math.min(.34, alpha * .44)})`;
        context.lineWidth = Math.max(.45, particle.size * .38);
        context.stroke();
      }
      drawGlowDot(point.x, point.y, particle.size, alpha);
      particle.previous = point;
      if (progress > .92) {
        drawGlowDot(end.x, end.y, particle.size * .45, alpha * .48);
      }
    }

    if (ignitionStart) {
      const elapsed = now - ignitionStart;
      for (const particle of gatherParticles) {
        const t = Math.max(0, Math.min(1, (elapsed - particle.delay) / particle.duration));
        if (t <= 0) continue;
        const start = {
          x: boardRect.left + particle.startOffset.x,
          y: boardRect.top + particle.startOffset.y,
        };
        const end = {
          x: badgeCenter.x + particle.targetOffset.x,
          y: badgeCenter.y + particle.targetOffset.y,
        };
        const control = makeControlWithSide(
          start, end, particle.bend, particle.side
        );
        const point = bezier(start, control, end, t);
        const alpha = Math.sin(Math.PI * Math.min(1, t * 1.08)) * .86;
        drawGlowDot(point.x, point.y, particle.size, alpha);
      }
      if (!ignitionBurstPlayed && now >= ignitionBurstAt) {
        ignitionBurstPlayed = true;
        playBurst();
      }
      if (ignitionDone && now >= ignitionBurstAt + 420) {
        const callback = ignitionDone;
        ignitionDone = null;
        ignitionStart = 0;
        gatherParticles.length = 0;
        if (ignitionMirror) {
          ignitionMirror.remove();
          ignitionMirror = null;
        }
        if (!state.sent) callback();
      }
    }

    for (let index = burstParticles.length - 1; index >= 0; index -= 1) {
      const particle = burstParticles[index];
      if (particle.delay > 0) {
        particle.delay -= 1;
        continue;
      }
      const spinCos = Math.cos(particle.spin || 0);
      const spinSin = Math.sin(particle.spin || 0);
      const rotatedVx = particle.vx * spinCos - particle.vy * spinSin;
      const rotatedVy = particle.vx * spinSin + particle.vy * spinCos;
      particle.vx = rotatedVx;
      particle.vy = rotatedVy;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vx *= .992;
      particle.vy = particle.vy * .992 + particle.gravity;
      particle.life -= 1;
      if (particle.life <= 0) {
        burstParticles.splice(index, 1);
        continue;
      }
      const alpha = (particle.life / particle.maxLife) * particle.alpha;
      drawGlowDot(
        badgeCenter.x + particle.x,
        badgeCenter.y + particle.y,
        particle.size,
        alpha,
        particle.color,
      );
    }
    context.restore();
  }

  function playBurst() {
    els.patCore.classList.add("is-lit");
    els.scene.classList.add("is-lit");
    window.setTimeout(() => els.patCore.classList.remove("is-lit"), 680);
    window.setTimeout(() => els.scene.classList.remove("is-lit"), 1900);

    for (let index = 0; index < 128; index += 1) {
      const angle = (Math.PI * 2 * index) / 128 + randomBetween(-.42, .42);
      const upward = Math.random() < .64;
      const speed = randomBetween(1.4, upward ? 6.2 : 4.3);
      const life = Math.floor(randomBetween(48, 112));
      burstParticles.push({
        x: randomBetween(-8, 8),
        y: randomBetween(-8, 8),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (upward ? randomBetween(.4, 1.8) : .1),
        gravity: randomBetween(.015, .045),
        spin: randomBetween(-.018, .018),
        delay: Math.floor(randomBetween(0, 10)),
        life,
        maxLife: life,
        size: randomBetween(.9, 2.7),
        alpha: randomBetween(.56, 1),
        color: index % 5 === 0
          ? "214,231,255"
          : index % 3 === 0
            ? "178,151,255"
            : "105,210,255",
      });
    }
    for (let index = 0; index < 16; index += 1) {
      const angle = randomBetween(Math.PI * 1.08, Math.PI * 1.92);
      const life = Math.floor(randomBetween(130, 190));
      burstParticles.push({
        x: 0,
        y: 0,
        vx: Math.cos(angle) * randomBetween(.8, 2.1),
        vy: Math.sin(angle) * randomBetween(1.8, 4.5),
        gravity: -.004,
        spin: randomBetween(-.008, .008),
        delay: Math.floor(randomBetween(0, 16)),
        life,
        maxLife: life,
        size: randomBetween(.6, 1.4),
        alpha: randomBetween(.32, .7),
        color: "160,228,255",
      });
    }
  }

  function startTextIgnition(done) {
    const content = trimmedContent();
    const badgeRect = els.patCore.getBoundingClientRect();
    const boardRect = els.messageBoard.getBoundingClientRect();
    const badgeSpan = Math.min(34, Math.max(22, badgeRect.width * .22));
    const mirror = document.createElement("div");
    mirror.className = "text-mirror";
    mirror.setAttribute("aria-hidden", "true");
    const entries = [];
    Array.from(content).forEach((character) => {
      if (character === "\n") {
        mirror.appendChild(document.createElement("br"));
        return;
      }
      const span = document.createElement("span");
      span.textContent = character === " " ? "\u00A0" : character;
      span.style.setProperty("--fx-x", `${randomBetween(-4.5, 4.5)}px`);
      span.style.setProperty("--fx-y", `${randomBetween(-8, -2)}px`);
      span.style.setProperty("--fx-r", `${randomBetween(-9, 9)}deg`);
      mirror.appendChild(span);
      entries.push({ character, span });
    });
    const oldMirror = els.messageBoard.querySelector(".text-mirror");
    if (oldMirror) oldMirror.remove();
    els.messageBoard.appendChild(mirror);
    ignitionMirror = mirror;
    els.noteInput.classList.add("is-dissolving");

    // 必须等镜像排版完成后再读取每个字符的真实位置。
    const visibleEntries = entries.filter(({ character, span }) => {
      const rect = span.getBoundingClientRect();
      return character.trim() && rect.width > 0 && rect.height > 0;
    });
    const particlePerCharacter = 4;
    const particleCap = 190;
    let latestArrival = 0;
    gatherParticles.length = 0;
    let emitted = 0;
    const fadeWindow = Math.min(680, Math.max(260, visibleEntries.length * 14));
    visibleEntries.forEach(({ span }, characterIndex) => {
      const rect = span.getBoundingClientRect();
      const fadeDelay = Math.round(
        (characterIndex / Math.max(1, visibleEntries.length - 1)) * fadeWindow
        + randomBetween(0, 75)
      );
      window.setTimeout(() => span.classList.add("is-out"), fadeDelay);
      for (let sub = 0; sub < particlePerCharacter; sub += 1) {
        if (emitted >= particleCap) break;
        emitted += 1;
        const particle = {
          startOffset: {
            x: rect.left - boardRect.left
              + randomBetween(1, Math.max(2, rect.width - 1)),
            y: rect.top - boardRect.top
              + randomBetween(1, Math.max(2, rect.height - 1)),
          },
          targetOffset: {
            x: randomBetween(-badgeSpan, badgeSpan),
            y: randomBetween(-badgeSpan, badgeSpan),
          },
          bend: randomBetween(22, 92),
          side: Math.random() < .5 ? -1 : 1,
          delay: fadeDelay + randomBetween(0, 150),
          duration: randomBetween(780, 1260),
          size: randomBetween(.72, 2.15),
        };
        latestArrival = Math.max(
          latestArrival, particle.delay + particle.duration
        );
        gatherParticles.push(particle);
      }
    });
    if (!gatherParticles.length) {
      const rect = els.noteInput.getBoundingClientRect();
      for (let index = 0; index < 12; index += 1) {
        gatherParticles.push({
          startOffset: {
            x: rect.left - boardRect.left
              + randomBetween(8, Math.max(9, rect.width - 8)),
            y: rect.top - boardRect.top
              + randomBetween(8, Math.max(9, rect.height - 8)),
          },
          targetOffset: {
            x: randomBetween(-badgeSpan + 3, badgeSpan - 3),
            y: randomBetween(-badgeSpan + 3, badgeSpan - 3),
          },
          bend: randomBetween(25, 90),
          side: Math.random() < .5 ? -1 : 1,
          delay: randomBetween(0, 180),
          duration: randomBetween(780, 1200),
          size: randomBetween(.8, 2),
        });
        latestArrival = Math.max(latestArrival, 1380);
      }
    }
    ignitionStart = performance.now();
    ignitionBurstAt = ignitionStart + Math.max(1480, latestArrival + 90);
    ignitionBurstPlayed = false;
    ignitionDone = done;
  }

  function startParticleField() {
    resizeCanvas();
    if (!particleFrame) {
      particleFrame = requestAnimationFrame(tickParticles);
    }
  }

  async function boot() {
    initializeTelegramViewport();
    const preview = previewProfile();
    if (preview) {
      state.preview = true;
      state.ticket = null;
      els.previewRibbon.hidden = false;
      els.identityPat.hidden = false;
      showApp(preview);
      return;
    }

    const ticket = new URLSearchParams(window.location.search).get("ticket");
    if (!ticket) {
      showGate("missing");
      return;
    }
    state.ticket = ticket;
    const verification = await verifyTicket(ticket);
    if (!verification.ok) {
      showGate(verification.reason);
      return;
    }
    showApp(verification.profile);
  }

  els.noteInput.addEventListener("input", refreshComposer);
  els.noteInput.addEventListener("focus", () => {
    window.setTimeout(() => {
      if (document.activeElement === els.noteInput) {
        els.messageBoard.scrollIntoView({ block: "nearest", behavior: "auto" });
      }
    }, 180);
  });
  els.noteInput.addEventListener("paste", () => {
    window.setTimeout(refreshComposer, 0);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.submitting && !state.sent) {
      finishSending();
    }
  });
  els.igniteButton.addEventListener("click", beginIgnite);
  els.sendFireflyBtn.addEventListener("click", finishSending);
  els.gateCloseBtn.addEventListener("click", () => {
    if (tg && typeof tg.close === "function") tg.close();
  });
  els.sentCloseBtn.addEventListener("click", () => {
    if (tg && typeof tg.close === "function") tg.close();
  });
  window.addEventListener("resize", resizeCanvas);

  boot().catch((error) => {
    console.error("树洞 Mini App 启动失败", error);
    showGate("default");
  });
})();
