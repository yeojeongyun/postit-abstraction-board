const colors = ["#dff0ff", "#fff1c8", "#ddf6eb", "#ffe1eb", "#ece6ff", "#d5f3f1", "#e8edf3", "#ffead2"];
const sampleTexts = [
  "사람이 너무 많아요",
  "줄이 길어서 오래 기다려요",
  "배식구 앞이 막혀요",
  "점심시간이 너무 짧아요",
  "친구들이 한꺼번에 몰려요",
  "어디가 덜 붐비는지 몰라요",
  "기다리다 보면 쉬는 시간이 줄어요",
  "줄 길이를 미리 알고 싶어요",
  "혼잡하면 나중에 가고 싶어요",
  "예상 대기시간이 있으면 좋겠어요",
  "초록·노랑·빨강으로 보이면 쉬울 것 같아요",
];

let appState = null;
let localNotes = [];
let selectedTeamId = null;
let currentImage = null;
let polling = null;
let dirty = false;
let groupNameSaveTimer = null;
const extractionDrafts = {};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const teacherPanel = $("#teacherPanel");
const studentPanel = $("#studentPanel");
const teacherMode = $("#teacherMode");
const studentMode = $("#studentMode");
const pasteZone = $("#pasteZone");
const previewImage = $("#previewImage");
const noteEditor = $("#noteEditor");
const ocrStatus = $("#ocrStatus");
const teamInput = $("#teamInput");
const studentUrl = $("#studentUrl");
const teacherDashboard = $("#teacherDashboard");
const teamButtons = $("#teamButtons");
const boardCard = $("#boardCard");
const teamSelectCard = $("#teamSelectCard");
const boardTitle = $("#boardTitle");
const groupCount = $("#groupCount");
const groupsEl = $("#groups");
const pool = $("#pool");

studentUrl.textContent = `${location.origin}?student=1`;

function uid(prefix = "note") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function api(path, method = "GET", body = null) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function setMode(mode) {
  const isTeacher = mode === "teacher";
  teacherPanel.classList.toggle("hidden", !isTeacher);
  studentPanel.classList.toggle("hidden", isTeacher);
  teacherMode.classList.toggle("active", isTeacher);
  studentMode.classList.toggle("active", !isTeacher);
}

teacherMode.onclick = () => setMode("teacher");
studentMode.onclick = () => setMode("student");
if (new URLSearchParams(location.search).has("student")) setMode("student");

function noteObject(text, i) {
  return { id: uid(), text: text.trim(), color: colors[i % colors.length] };
}

function renderNoteEditor() {
  noteEditor.innerHTML = "";
  localNotes.forEach((note, i) => {
    const row = document.createElement("div");
    row.className = "edit-row";
    row.innerHTML = `
      <span class="color-dot" style="background:${note.color}"></span>
      <input maxlength="120" value="${escapeHtml(note.text)}" aria-label="포스트잇 내용">
      <button class="delete" title="삭제">×</button>
    `;
    row.querySelector("input").addEventListener("input", (e) => {
      note.text = e.target.value;
      dirty = true;
    });
    row.querySelector(".delete").addEventListener("click", () => {
      localNotes.splice(i, 1);
      renderNoteEditor();
      dirty = true;
    });
    noteEditor.appendChild(row);
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function setStatus(text) {
  ocrStatus.textContent = text;
}

pasteZone.addEventListener("click", () => pasteZone.focus());
pasteZone.addEventListener("paste", async (e) => {
  const item = Array.from(e.clipboardData.items).find(it => it.type.startsWith("image/"));
  if (!item) return;
  const file = item.getAsFile();
  const dataUrl = await fileToDataUrl(file);
  currentImage = await loadImage(dataUrl);
  previewImage.src = dataUrl;
  pasteZone.classList.add("has-image");
  setStatus("이미지를 붙여넣었습니다. ‘포스트잇 자동 추출’을 눌러 주세요.");
});

$("#sampleBtn").onclick = () => {
  localNotes = sampleTexts.map(noteObject);
  renderNoteEditor();
  setStatus("예시 포스트잇을 불러왔습니다.");
};

$("#addNoteBtn").onclick = () => {
  localNotes.push(noteObject("새 포스트잇", localNotes.length));
  renderNoteEditor();
};

$("#clearBtn").onclick = async () => {
  if (!confirm("전체 상태를 초기화할까요?")) return;
  await api("/api/reset", "POST", {});
  localNotes = [];
  selectedTeamId = null;
  currentImage = null;
  previewImage.src = "";
  pasteZone.classList.remove("has-image");
  renderNoteEditor();
  await refresh();
};

$("#extractBtn").onclick = async () => {
  if (!currentImage) {
    setStatus("먼저 이미지를 Ctrl+V로 붙여넣어 주세요.");
    return;
  }
  setStatus("포스트잇 색 영역을 찾는 중...");
  const regions = detectStickyRegions(currentImage);
  if (!regions.length) {
    setStatus("색 포스트잇을 찾지 못했습니다. 예시를 불러오거나 직접 추가해 주세요.");
    return;
  }
  setStatus(`${regions.length}개 포스트잇 후보를 찾았습니다. 글자를 읽는 중...`);
  const texts = await recognizeRegions(currentImage, regions);
  localNotes = texts.map((text, i) => noteObject(text || `포스트잇 ${i + 1}`, i));
  renderNoteEditor();
  setStatus(`${localNotes.length}개 포스트잇을 생성했습니다. 내용이 어색하면 수정한 뒤 배포하세요.`);
};

$("#publishBtn").onclick = async () => {
  const names = teamInput.value.split(/\n|,/).map(v => v.trim()).filter(Boolean);
  if (!names.length) return alert("조 이름을 1개 이상 입력해 주세요.");
  if (!localNotes.length) return alert("포스트잇을 먼저 만들거나 예시를 불러와 주세요.");
  const teams = names.map((name, idx) => {
    const id = appState?.teams?.[idx]?.id || `team-${idx + 1}`;
    return { id, name, groupCount: appState?.teams?.[idx]?.groupCount || 4 };
  });
  appState = await api("/api/teacher", "POST", { notes: localNotes, teams });
  dirty = false;
  renderTeacherDashboard();
  renderTeamButtons();
  alert("학생 화면에 배포했습니다.");
};

async function refresh() {
  appState = await api("/api/state");
  if (!dirty && (!localNotes.length || localNotes.length === appState.notes.length)) {
    localNotes = appState.notes.map(n => ({ ...n }));
    renderNoteEditor();
  }
  renderTeacherDashboard();
  renderTeamButtons();
  if (selectedTeamId && !isEditingGroupName()) renderBoard();
}

function renderTeamButtons() {
  teamButtons.innerHTML = "";
  if (!appState?.teams?.length) {
    teamButtons.innerHTML = `<p>아직 선생님이 조를 배포하지 않았습니다.</p>`;
    return;
  }
  appState.teams.forEach(team => {
    const btn = document.createElement("button");
    btn.textContent = team.name;
    btn.onclick = () => selectTeam(team.id);
    teamButtons.appendChild(btn);
  });
}

function selectTeam(id) {
  selectedTeamId = id;
  teamSelectCard.classList.add("hidden");
  boardCard.classList.remove("hidden");
  renderBoard();
}

$("#backToTeams").onclick = () => {
  selectedTeamId = null;
  boardCard.classList.add("hidden");
  teamSelectCard.classList.remove("hidden");
};

groupCount.onchange = async () => {
  const team = getSelectedTeam();
  if (!team) return;
  team.groupCount = Number(groupCount.value);
  team.groupNames = Array.from({ length: team.groupCount }, (_, i) => team.groupNames?.[i] || `${i + 1}그룹`);
  await saveTeam(team);
  renderBoard();
};

function getSelectedTeam() {
  return appState?.teams?.find(t => t.id === selectedTeamId);
}

function renderBoard() {
  const team = getSelectedTeam();
  if (!team) return;
  boardTitle.textContent = `${team.name} 그룹화 보드`;
  groupCount.value = String(team.groupCount || 4);
  const placements = team.placements || {};
  renderDropNotes(pool.querySelector(".notes"), null, placements);

  groupsEl.innerHTML = "";
  for (let i = 0; i < team.groupCount; i++) {
    const box = document.createElement("section");
    box.className = "group-box dropzone";
    box.dataset.group = String(i);
    box.innerHTML = `
      <input class="group-name" maxlength="20" value="${escapeHtml(team.groupNames?.[i] || `${i + 1}그룹`)}" aria-label="그룹 이름">
      <div class="notes"></div>
      <div class="core-tools">
        <button type="button" class="extract-core secondary">핵심 추출</button>
        <div class="core-extractor hidden"></div>
      </div>
    `;
    const input = box.querySelector(".group-name");
    input.addEventListener("input", () => {
      const value = input.value.slice(0, 20);
      if (input.value !== value) input.value = value;
      team.groupNames[i] = value || `${i + 1}그룹`;
      queueGroupNameSave(team);
    });
    input.addEventListener("blur", async () => {
      team.groupNames[i] = input.value.slice(0, 20) || `${i + 1}그룹`;
      await saveTeam(team);
    });
    renderDropNotes(box.querySelector(".notes"), i, placements);
    bindCoreExtractor(box, team, i);
    groupsEl.appendChild(box);
  }
  bindDropzones();
}

function bindCoreExtractor(box, team, groupIndex) {
  const button = box.querySelector(".extract-core");
  const extractor = box.querySelector(".core-extractor");
  const key = draftKey(team.id, groupIndex);
  if (extractionDrafts[key]?.open) renderCoreExtractor(extractor, team, groupIndex);

  button.addEventListener("click", () => {
    const notes = getGroupNotes(team, groupIndex);
    if (!notes.length) {
      alert("먼저 이 그룹 안에 포스트잇을 넣어 주세요.");
      return;
    }
    extractionDrafts[key] = {
      open: true,
      selected: extractionDrafts[key]?.selected || [],
      final: extractionDrafts[key]?.final || "",
    };
    renderCoreExtractor(extractor, team, groupIndex);
  });
}

function renderCoreExtractor(container, team, groupIndex) {
  const key = draftKey(team.id, groupIndex);
  const draft = extractionDrafts[key] || { open: true, selected: [], final: "" };
  const selected = new Set(draft.selected || []);
  const tokens = buildCoreTokens(getGroupNotes(team, groupIndex));
  const finalValue = draft.final || "";
  container.classList.remove("hidden");
  container.innerHTML = `
    <p class="core-guide">중요한 단어를 클릭해 빨갛게 표시하고, 핵심 요소 이름을 아래에 적어 보세요.</p>
    <div class="token-list">
      ${tokens.map(token => `<button type="button" class="token ${selected.has(token) ? "selected" : ""}" data-token="${escapeHtml(token)}">${escapeHtml(token)}</button>`).join("") || `<span class="empty-token">표시할 단어가 없습니다.</span>`}
    </div>
    <label class="core-final">
      최종 핵심 요소
      <input class="core-input" maxlength="20" value="${escapeHtml(finalValue)}" placeholder="예: 줄 상태">
    </label>
    <button type="button" class="apply-core">그룹명에 넣기</button>
  `;

  container.querySelectorAll(".token").forEach(tokenButton => {
    tokenButton.addEventListener("click", () => {
      const token = tokenButton.dataset.token;
      const next = extractionDrafts[key] || { open: true, selected: [], final: "" };
      const selectedTokens = new Set(next.selected || []);
      if (selectedTokens.has(token)) selectedTokens.delete(token);
      else selectedTokens.add(token);
      next.selected = Array.from(selectedTokens);
      next.final = container.querySelector(".core-input").value;
      next.open = true;
      extractionDrafts[key] = next;
      renderCoreExtractor(container, team, groupIndex);
    });
  });

  const input = container.querySelector(".core-input");
  input.addEventListener("input", () => {
    extractionDrafts[key] = {
      ...(extractionDrafts[key] || {}),
      open: true,
      selected: extractionDrafts[key]?.selected || [],
      final: input.value.slice(0, 20),
    };
  });

  container.querySelector(".apply-core").addEventListener("click", async () => {
    const value = input.value.trim().slice(0, 20);
    if (!value) return alert("최종 핵심 요소를 입력해 주세요.");
    team.groupNames[groupIndex] = value;
    await saveTeam(team);
    renderBoard();
  });
}

function draftKey(teamId, groupIndex) {
  return `${teamId}:${groupIndex}`;
}

function getGroupNotes(team, groupIndex) {
  const placements = team.placements || {};
  return appState.notes.filter(note => placements[note.id] === groupIndex);
}

function buildCoreTokens(notes) {
  const tokens = [];
  notes.forEach(note => {
    String(note.text || "")
      .replace(/[.,!?~·…“”"':;()[\]{}<>]/g, " ")
      .split(/\s+/)
      .map(normalizeToken)
      .filter(Boolean)
      .forEach(token => tokens.push(token));
  });
  return Array.from(new Set(tokens)).slice(0, 28);
}

function normalizeToken(token) {
  let value = token.trim();
  if (!value) return "";
  const map = {
    "길어서": "길다",
    "길어요": "길다",
    "길어": "길다",
    "많아요": "많다",
    "많아": "많다",
    "막혀요": "막힘",
    "몰려요": "몰림",
    "기다려요": "기다림",
    "줄어요": "줄어듦",
    "싶어요": "필요",
    "좋겠어요": "필요",
  };
  value = map[value] || value;
  value = value.replace(/(은|는|을|를|에|에서|으로|로|와|과|도|만)$/g, "");
  if (value.length < 1) return "";
  return value.slice(0, 12);
}

function suggestCoreName(tokens) {
  const priority = [
    ["대기", "대기시간", "기다림", "오래"],
    ["줄", "줄이", "줄길이", "길다"],
    ["사람", "친구들", "많다", "몰림"],
    ["배식구", "막힘"],
    ["색", "초록", "노랑", "빨강"],
    ["어디", "붐비는지", "위치"],
  ];
  const joined = tokens.join(" ");
  for (const group of priority) {
    if (group.some(word => joined.includes(word))) {
      if (group.includes("대기시간")) return "예상 대기시간";
      if (group.includes("줄")) return "줄 상태";
      if (group.includes("사람")) return "대기 인원";
      if (group.includes("배식구")) return "혼잡 위치";
      if (group.includes("색")) return "표현 방식";
      if (group.includes("어디")) return "혼잡 위치";
    }
  }
  return tokens.slice(0, 2).join(" ");
}

function renderDropNotes(container, group, placements) {
  container.innerHTML = "";
  const notes = appState.notes.filter(note => {
    const placed = placements[note.id] ?? null;
    return group === null ? placed === null || placed === undefined : placed === group;
  });
  notes.forEach(note => container.appendChild(stickyEl(note)));
}

function stickyEl(note) {
  const el = document.createElement("div");
  el.className = "sticky";
  el.draggable = true;
  el.dataset.noteId = note.id;
  el.style.background = note.color;
  el.textContent = note.text;
  el.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData("text/plain", note.id);
    e.dataTransfer.effectAllowed = "move";
  });
  return el;
}

function bindDropzones() {
  $$(".dropzone").forEach(zone => {
    zone.addEventListener("dragover", e => {
      e.preventDefault();
      zone.classList.add("drag-over");
    });
    zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
    zone.addEventListener("drop", async e => {
      e.preventDefault();
      zone.classList.remove("drag-over");
      const noteId = e.dataTransfer.getData("text/plain");
      const team = getSelectedTeam();
      if (!team || !noteId) return;
      const group = zone.dataset.group === "pool" ? null : Number(zone.dataset.group);
      team.placements = { ...(team.placements || {}), [noteId]: group };
      await saveTeam(team);
      renderBoard();
    });
  });
}

async function saveTeam(team) {
  const saved = await api(`/api/team/${encodeURIComponent(team.id)}`, "POST", {
    groupCount: team.groupCount,
    placements: team.placements || {},
    groupNames: team.groupNames || [],
  });
  const idx = appState.teams.findIndex(t => t.id === saved.id);
  if (idx >= 0) appState.teams[idx] = saved;
}

function queueGroupNameSave(team) {
  clearTimeout(groupNameSaveTimer);
  groupNameSaveTimer = setTimeout(() => {
    saveTeam(team).catch(console.warn);
  }, 350);
}

function isEditingGroupName() {
  return document.activeElement && (
    document.activeElement.classList?.contains("group-name") ||
    document.activeElement.classList?.contains("core-input")
  );
}

function renderTeacherDashboard() {
  teacherDashboard.innerHTML = "";
  if (!appState?.teams?.length) {
    teacherDashboard.innerHTML = `<p>아직 배포된 조가 없습니다.</p>`;
    return;
  }
  appState.teams.forEach(team => {
    const card = document.createElement("section");
    card.className = "team-mini";
    const groupedCount = Object.values(team.placements || {}).filter(v => v !== null && v !== undefined).length;
    card.innerHTML = `
      <div class="mini-head">
        <strong>${escapeHtml(team.name)}</strong>
        <span>${groupedCount}/${appState.notes.length}개 분류</span>
      </div>
      <div class="mini-groups"></div>
    `;
    const miniGroups = card.querySelector(".mini-groups");
    for (let i = 0; i < (team.groupCount || 4); i++) {
      const group = document.createElement("div");
      group.className = "mini-group";
      group.innerHTML = `<div class="mini-group-title">${escapeHtml(team.groupNames?.[i] || `${i + 1}그룹`)}</div>`;
      appState.notes
        .filter(note => (team.placements || {})[note.id] === i)
        .forEach(note => {
          const chip = document.createElement("span");
          chip.className = "mini-note";
          chip.style.background = note.color;
          chip.textContent = note.text;
          group.appendChild(chip);
        });
      miniGroups.appendChild(group);
    }
    teacherDashboard.appendChild(card);
  });
}

function fileToDataUrl(file) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function detectStickyRegions(img) {
  const canvas = $("#workCanvas");
  const maxW = 1200;
  const scale = Math.min(1, maxW / img.naturalWidth);
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max - min;
      const bright = (r + g + b) / 3;
      const pastel = bright > 180 && bright < 253 && sat > 12;
      const notBlueDots = !(b > 220 && r > 210 && g > 225 && sat < 30);
      if (pastel && notBlueDots) mask[y * width + x] = 1;
    }
  }
  const seen = new Uint8Array(width * height);
  const regions = [];
  const qx = [], qy = [];
  const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
  for (let sy = 0; sy < height; sy++) {
    for (let sx = 0; sx < width; sx++) {
      const start = sy * width + sx;
      if (!mask[start] || seen[start]) continue;
      let minX = sx, maxX = sx, minY = sy, maxY = sy, count = 0;
      qx.length = 0; qy.length = 0; qx.push(sx); qy.push(sy); seen[start] = 1;
      for (let qi = 0; qi < qx.length; qi++) {
        const x = qx[qi], y = qy[qi];
        count++;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        for (const [dx, dy] of dirs) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          if (mask[ni] && !seen[ni]) { seen[ni] = 1; qx.push(nx); qy.push(ny); }
        }
      }
      const w = maxX - minX + 1, h = maxY - minY + 1;
      const area = w * h;
      if (count > 1000 && w > 80 && h > 35 && w < width * 0.45 && h < height * 0.25 && count / area > 0.35) {
        regions.push({
          x: Math.max(0, Math.round(minX / scale) - 10),
          y: Math.max(0, Math.round(minY / scale) - 10),
          w: Math.round(w / scale) + 20,
          h: Math.round(h / scale) + 20,
        });
      }
    }
  }
  return mergeRegions(regions).sort((a, b) => a.y === b.y ? a.x - b.x : a.y - b.y).slice(0, 60);
}

function mergeRegions(regions) {
  const out = [];
  for (const r of regions) {
    const near = out.find(o => !(r.x > o.x + o.w + 20 || o.x > r.x + r.w + 20 || r.y > o.y + o.h + 20 || o.y > r.y + r.h + 20));
    if (near) {
      const x1 = Math.min(near.x, r.x), y1 = Math.min(near.y, r.y);
      const x2 = Math.max(near.x + near.w, r.x + r.w), y2 = Math.max(near.y + near.h, r.y + r.h);
      near.x = x1; near.y = y1; near.w = x2 - x1; near.h = y2 - y1;
    } else out.push({ ...r });
  }
  return out;
}

async function recognizeRegions(img, regions) {
  if ("TextDetector" in window) {
    try {
      const detector = new TextDetector();
      const texts = [];
      for (const region of regions) {
        const blob = await cropBlob(img, region);
        const bitmap = await createImageBitmap(blob);
        const result = await detector.detect(bitmap);
        texts.push(cleanText(result.map(r => r.rawValue).join(" ")));
      }
      return texts;
    } catch (e) {
      console.warn("TextDetector failed", e);
    }
  }
  if (window.Tesseract) {
    try {
      setStatus("OCR 모델을 불러오는 중입니다. 처음에는 시간이 걸릴 수 있습니다.");
      const worker = await Tesseract.createWorker("kor+eng");
      const texts = [];
      for (let i = 0; i < regions.length; i++) {
        setStatus(`글자 읽는 중... ${i + 1}/${regions.length}`);
        const blob = await cropBlob(img, regions[i]);
        const { data } = await worker.recognize(blob);
        texts.push(cleanText(data.text));
      }
      await worker.terminate();
      return texts;
    } catch (e) {
      console.warn("Tesseract failed", e);
      setStatus("OCR을 사용할 수 없어 포스트잇 후보만 만들었습니다. 내용을 직접 수정해 주세요.");
    }
  }
  return regions.map((_, i) => `포스트잇 ${i + 1}`);
}

function cropBlob(img, region) {
  const canvas = $("#workCanvas");
  canvas.width = region.w;
  canvas.height = region.h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

function cleanText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/[|{}[\]<>]/g, "")
    .trim()
    .slice(0, 80);
}

refresh();
polling = setInterval(refresh, 1000);
