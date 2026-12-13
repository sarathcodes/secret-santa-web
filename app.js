/* ==========================================================================
   Secret Santa Web App — Client connected to Server API
   ========================================================================== */

(function () {
  "use strict";

  let board = {
    title: "Holiday Secret Santa",
    budget: "£10",
    friends: [],
  };
  let soundOn = true;
  let activeFriend = null;
  let activeCode = "";
  let revealing = false;

  const el = {
    exchangeTags: document.getElementById("exchange-tags"),
    progressFill: document.getElementById("progress-fill"),
    progressText: document.getElementById("progress-text"),
    boardError: document.getElementById("board-error"),
    selectionGrid: document.getElementById("selection-grid"),
    allDoneCard: document.getElementById("all-done-card"),

    btnShareUrl: document.getElementById("btn-share-url"),
    btnToggleSound: document.getElementById("btn-toggle-sound"),
    btnCodeLogin: document.getElementById("btn-code-login"),
    btnReshuffle: document.getElementById("btn-reshuffle"),

    revealModal: document.getElementById("reveal-modal"),
    modalConfirm: document.getElementById("modal-confirm"),
    modalTitle: document.getElementById("modal-title"),
    modalSubtitle: document.getElementById("modal-subtitle"),
    friendCodeInput: document.getElementById("friend-code-input"),
    friendCodeError: document.getElementById("friend-code-error"),
    btnModalCancel: document.getElementById("btn-modal-cancel"),
    btnModalConfirm: document.getElementById("btn-modal-confirm"),
    modalUnwrap: document.getElementById("modal-unwrap"),
    unwrapEyebrow: document.getElementById("unwrap-eyebrow"),
    unwrapHeading: document.getElementById("unwrap-heading"),
    btnGiftBox: document.getElementById("btn-gift-box"),
    tapHint: document.getElementById("tap-hint"),
    matchSlip: document.getElementById("match-slip"),
    matchName: document.getElementById("match-name"),
    matchFamily: document.getElementById("match-family"),
    matchMeta: document.getElementById("match-meta"),
    btnModalDone: document.getElementById("btn-modal-done"),

    adminModal: document.getElementById("admin-modal"),
    adminKeyInput: document.getElementById("admin-key-input"),
    adminError: document.getElementById("admin-error"),
    btnAdminCancel: document.getElementById("btn-admin-cancel"),
    btnAdminSubmit: document.getElementById("btn-admin-submit"),

    toast: document.getElementById("toast"),
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function initials(name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.trim().slice(0, 2).toUpperCase();
  }

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2600);
  }

  // Subtle Web Audio chime
  let audioCtx = null;
  function playChime() {
    if (!soundOn) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const now = audioCtx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + idx * 0.085);
        gain.gain.setValueAtTime(0.001, now + idx * 0.085);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.085 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.45);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.085);
        osc.stop(now + idx * 0.085 + 0.48);
      });
    } catch (_) {}
  }

  async function fetchBoard() {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) throw new Error("Server error");
      board = await res.json();
      el.boardError.classList.add("hidden");
      render();
    } catch (_) {
      el.boardError.textContent = "Could not connect to the Secret Santa server. Please refresh.";
      el.boardError.classList.remove("hidden");
    }
  }

  function render() {
    el.btnToggleSound.textContent = soundOn ? "Sound: On" : "Sound: Off";
    el.btnToggleSound.setAttribute("aria-pressed", String(soundOn));

    const total = board.friends.length;
    const picked = board.friends.filter((f) => f.claimed).length;
    const pct = total ? Math.round((picked / total) * 100) : 0;

    el.exchangeTags.innerHTML = [
      `<span><strong>${escapeHtml(board.title)}</strong></span>`,
      `<span>Budget: <strong>${escapeHtml(board.budget)}</strong></span>`,
      `<span>Rule: <strong>No same-family matches</strong></span>`,
    ].join("");

    el.progressFill.style.width = `${pct}%`;
    el.progressText.textContent = `${picked} / ${total} picked`;

    const sortedFriends = board.friends
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));

    el.selectionGrid.innerHTML = sortedFriends
      .map(
        (f) => `
        <button
          type="button"
          class="name-card ${f.claimed ? "claimed" : ""}"
          data-select-friend="${escapeHtml(f.id)}"
          ${f.claimed ? "disabled" : ""}
        >
          <div class="avatar" style="background:${escapeHtml(f.color)}">
            <img src="avatars/${escapeHtml(f.name.toLowerCase())}.jpg" alt="${escapeHtml(f.name)}" onerror="this.remove()" />
            <span>${escapeHtml(initials(f.name))}</span>
          </div>
          <span class="name-card-title">${escapeHtml(f.name)}</span>
          <span class="name-card-status">${f.claimed ? "Picked &#10003;" : "Tap to unwrap"}</span>
        </button>
      `
      )
      .join("");

    el.allDoneCard.classList.toggle("hidden", total === 0 || picked < total);
  }

  function openConfirmModal(friend) {
    activeFriend = friend || null;
    activeCode = "";
    el.friendCodeInput.value = "";
    el.friendCodeError.classList.add("hidden");
    if (friend) {
      el.modalTitle.textContent = `Are you ${friend.name}?`;
      el.modalSubtitle.textContent =
        "Enter your funny Christmas code to unwrap your Secret Santa. Make sure nobody else is peeking!";
    } else {
      el.modalTitle.textContent = "Login with Christmas Code";
      el.modalSubtitle.textContent =
        "Enter your funny Christmas code to identify yourself and unwrap your Secret Santa.";
    }
    el.modalConfirm.classList.remove("hidden");
    el.modalUnwrap.classList.add("hidden");
    el.revealModal.classList.remove("hidden");
    el.friendCodeInput.focus();
  }

  function showUnwrapStage(friend) {
    el.modalConfirm.classList.add("hidden");
    el.modalUnwrap.classList.remove("hidden");
    el.unwrapEyebrow.textContent = friend ? `Secret Santa for ${friend.name}` : "Secret Santa";
    el.unwrapHeading.textContent = "Tap the gift to unwrap!";
    el.btnGiftBox.classList.remove("opened");
    el.btnGiftBox.classList.add("wiggle");
    el.btnGiftBox.disabled = false;
    el.tapHint.textContent = "Click the gift box";
    el.tapHint.classList.remove("hidden");
    el.matchSlip.classList.add("hidden");
    el.btnModalDone.classList.add("hidden");
  }

  async function unwrapGift() {
    if (!activeCode || revealing || el.btnGiftBox.classList.contains("opened")) return;
    revealing = true;
    el.tapHint.textContent = "Opening...";

    try {
      const res = await fetch("/api/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          friendId: activeFriend ? activeFriend.id : undefined,
          code: activeCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401 || res.status === 400) {
          el.modalUnwrap.classList.add("hidden");
          el.modalConfirm.classList.remove("hidden");
          el.friendCodeError.textContent = data.error || "Invalid Christmas code.";
          el.friendCodeError.classList.remove("hidden");
          el.friendCodeInput.focus();
          return;
        }
        showToast(data.error || "Could not unwrap gift.");
        closeRevealModal();
        fetchBoard();
        return;
      }

      el.unwrapEyebrow.textContent = `Secret Santa for ${data.giverName}`;
      el.btnGiftBox.classList.add("opened");
      el.btnGiftBox.classList.remove("wiggle");
      el.btnGiftBox.disabled = true;
      el.tapHint.classList.add("hidden");
      el.unwrapHeading.textContent = "Shh... keep it secret!";

      el.matchName.textContent = data.recipientName;
      el.matchFamily.textContent = `(${data.recipientFamily})`;
      el.matchMeta.textContent = `Gift Budget: ${data.budget}`;
      el.matchSlip.classList.remove("hidden");
      el.btnModalDone.classList.remove("hidden");

      playChime();
      launchConfetti();
      fetchBoard();
    } catch (_) {
      showToast("Network error — please try again.");
      el.tapHint.textContent = "Click the gift box";
    } finally {
      revealing = false;
    }
  }

  function closeRevealModal() {
    el.revealModal.classList.add("hidden");
    activeFriend = null;
  }

  // Events
  el.selectionGrid.addEventListener("click", (e) => {
    const card = e.target.closest("[data-select-friend]");
    if (!card || card.disabled) return;
    const friend = board.friends.find((f) => f.id === card.getAttribute("data-select-friend"));
    if (friend) openConfirmModal(friend);
  });

  el.btnCodeLogin.addEventListener("click", () => openConfirmModal(null));
  el.btnModalCancel.addEventListener("click", closeRevealModal);
  el.btnModalConfirm.addEventListener("click", () => {
    const code = el.friendCodeInput.value.trim();
    if (!code) {
      el.friendCodeError.textContent = "Please enter your Christmas code.";
      el.friendCodeError.classList.remove("hidden");
      el.friendCodeInput.focus();
      return;
    }
    activeCode = code;
    showUnwrapStage(activeFriend);
  });
  el.friendCodeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") el.btnModalConfirm.click();
  });
  el.btnGiftBox.addEventListener("click", unwrapGift);
  el.btnModalDone.addEventListener("click", () => {
    closeRevealModal();
    showToast("Saved! Your match is now locked.");
  });

  el.btnShareUrl.addEventListener("click", async () => {
    const url = window.location.origin + window.location.pathname;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Share link copied! Send it to your friends.");
    } catch (_) {
      prompt("Share this link with your friends:", url);
    }
  });

  el.btnToggleSound.addEventListener("click", () => {
    soundOn = !soundOn;
    render();
  });

  // Organizer Reshuffle Modal
  el.btnReshuffle.addEventListener("click", () => {
    el.adminKeyInput.value = "";
    el.adminError.classList.add("hidden");
    el.adminModal.classList.remove("hidden");
    el.adminKeyInput.focus();
  });

  el.btnAdminCancel.addEventListener("click", () => el.adminModal.classList.add("hidden"));

  el.btnAdminSubmit.addEventListener("click", async () => {
    const adminKey = el.adminKeyInput.value.trim();
    if (!adminKey) return;
    try {
      const res = await fetch("/api/admin/reshuffle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminKey }),
      });
      const data = await res.json();
      if (!res.ok) {
        el.adminError.textContent = data.error || "Invalid password.";
        el.adminError.classList.remove("hidden");
        return;
      }
      el.adminModal.classList.add("hidden");
      await fetchBoard();
      showToast("Fresh Secret Santa draw saved on server!");
    } catch (_) {
      el.adminError.textContent = "Network error — please try again.";
      el.adminError.classList.remove("hidden");
    }
  });

  // Ambient Snowfall + Confetti
  function initSnow() {
    const canvas = document.getElementById("snow-canvas");
    const ctx = canvas.getContext("2d");
    let w = (canvas.width = window.innerWidth);
    let h = (canvas.height = window.innerHeight);

    const flakes = Array.from({ length: 42 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 1.4 + Math.random() * 2.6,
      vy: 0.35 + Math.random() * 0.65,
      vx: -0.25 + Math.random() * 0.5,
      o: 0.25 + Math.random() * 0.35,
    }));

    window.addEventListener("resize", () => {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    });

    function tick() {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#c8bfb2";
      for (const f of flakes) {
        ctx.globalAlpha = f.o;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
        f.y += f.vy;
        f.x += f.vx;
        if (f.y > h + 6) {
          f.y = -6;
          f.x = Math.random() * w;
        }
        if (f.x > w + 6) f.x = -6;
        if (f.x < -6) f.x = w + 6;
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(tick);
    }
    tick();
  }

  function launchConfetti() {
    const canvas = document.getElementById("confetti-canvas");
    const ctx = canvas.getContext("2d");
    const w = (canvas.width = window.innerWidth);
    const h = (canvas.height = window.innerHeight);
    const colors = ["#b8292b", "#164232", "#c69232", "#e5b85c", "#2d6a4f"];

    const pieces = Array.from({ length: 70 }, () => ({
      x: w / 2 + (Math.random() - 0.5) * 100,
      y: h / 2 - 40,
      vx: (Math.random() - 0.5) * 11,
      vy: -5 - Math.random() * 8,
      size: 5 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      color: colors[Math.floor(Math.random() * colors.length)],
      life: 1,
    }));

    function frame() {
      ctx.clearRect(0, 0, w, h);
      let alive = false;
      for (const p of pieces) {
        if (p.life <= 0) continue;
        alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.28;
        p.rot += p.vrot;
        p.life -= 0.014;
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      }
      if (alive) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, w, h);
    }
    frame();
  }

  fetchBoard();
  initSnow();
})();
