// 课栈 CourseStack · 前端（原生 JS，无构建）
// 依赖接口：/api/courses /api/tasks /api/tools /api/operations
//          /api/agent/plan /api/runs /api/runs/:id/execute
//          /api/runs/:id/steps/:stepId/{confirm,skip} /api/runs/:id/undo

const $ = (s) => document.querySelector(s);

const state = {
  courses: [],
  tasks: [],
  tools: {},          // name -> {readonly, requiresConfirm, describe}
  ops: [],
  filter: "all",
  activeCourse: null,
  plan: null,
  runId: null,
  awaiting: null,
  materials: [],
  matQ: "",
  tab: "tasks",
};

/* ---------------- 基础 ---------------- */

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) {
    const e = body.error || {};
    throw new Error(e.message ? `${e.message}${e.hint ? "（" + e.hint + "）" : ""}` : `HTTP ${res.status}`);
  }
  return body.data;
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function fmt(iso) {
  if (!iso) return "未设置";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function toast(msg, isErr = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.className = "toast" + (isErr ? " err" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 2800);
}

const statusText = {
  PENDING: "待执行", RUNNING: "执行中", DONE: "已完成", FAILED: "失败",
  AWAITING_CONFIRM: "等待确认", SKIPPED: "已跳过", CONFIRMED: "已确认",
  ABORTED: "已中止", REVERTED: "已撤销", PARTIAL: "部分完成",
};

/* ---------------- 渲染：课程 ---------------- */

function renderCourses() {
  $("#course-count").textContent = state.courses.length;

  const all = `<li data-course="" class="${state.activeCourse === null ? "active" : ""}">
      <span class="cdot" style="background:#9aa4b2"></span>
      <span class="cname">全部课程</span></li>`;

  const items = state.courses.map((c) => `
    <li data-course="${c.id}" class="${state.activeCourse === c.id ? "active" : ""}">
      <span class="cdot" style="background:${esc(c.color || "#2F6FEB")}"></span>
      <span class="cname" title="${esc(c.name)}">${esc(c.name)}</span>
    </li>`).join("");

  const ul = $("#course-list");
  ul.innerHTML = all + items;
  ul.querySelectorAll("li").forEach((li) => {
    li.onclick = () => {
      state.activeCourse = li.dataset.course || null;
      renderCourses();
      renderTasks();
      if (state.tab === "mats") renderMaterials();
    };
  });

  $("#new-course").innerHTML = state.courses
    .map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
}

/* ---------------- 渲染：作业 ---------------- */

const courseName = (id) => state.courses.find((c) => c.id === id)?.name ?? "未归类";

function renderTasks() {
  const ul = $("#task-list");

  let rows = state.tasks;
  if (state.activeCourse) rows = rows.filter((t) => t.courseId === state.activeCourse);
  if (state.filter !== "all") rows = rows.filter((t) => t.status === state.filter);

  if (!rows.length) {
    ul.innerHTML = `<div class="empty">这里还没有作业</div>`;
    return;
  }

  ul.innerHTML = rows.map((t) => {
    const done = t.status === "DONE";
    const p = t.priority || 2;
    return `
    <li>
      <div class="ttop">
        <input type="checkbox" data-id="${t.id}" ${done ? "checked" : ""} />
        <span class="ttitle ${done ? "done" : ""}">${esc(t.title)}</span>
        <span class="tag p${p}">${p === 1 ? "高" : p === 3 ? "低" : "中"}</span>
      </div>
      <div class="tmeta">
        <span>${esc(courseName(t.courseId))}</span>
        <span>截止 ${fmt(t.dueAt)}</span>
        <span>${t.source === "ai" ? "AI 创建" : "手动"}</span>
      </div>
    </li>`;
  }).join("");

  ul.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.onchange = async () => {
      try {
        await api(`/api/tasks/${cb.dataset.id}`, {
          method: "PATCH",
          body: JSON.stringify({ status: cb.checked ? "DONE" : "TODO" }),
        });
        toast(cb.checked ? "已标记完成" : "已改回待办");
        await loadTasks();
      } catch (e) {
        toast(e.message, true);
        cb.checked = !cb.checked;
      }
    };
  });
}

/* ---------------- 渲染：资料 ------------------ */

function renderMaterials() {
  const ul = $("#material-list");
  let rows = state.materials;
  if (state.activeCourse) rows = rows.filter((m) => m.courseId === state.activeCourse);
  if (state.matQ) {
    const tokens = state.matQ.split(/\s+/).filter(Boolean);
    rows = rows.filter((m) => {
      const hay = `${m.title} ${m.tag ?? ""} ${m.preview ?? ""}`;
      return tokens.every((t) => hay.includes(t));
    });
  }

  if (!rows.length) {
    ul.innerHTML = `<div class="empty">没有资料${state.matQ ? "匹配「" + esc(state.matQ) + "」" : ""}</div>`;
    return;
  }

  ul.innerHTML = rows.map((m) => `
    <li data-id="${m.id}">
      <div class="mrow">
        <span class="mtitle">${esc(m.title)}</span>
        <span class="tag">${esc((m.ext || "").toUpperCase())}</span>
      </div>
      <div class="mub">
        <span>${esc(courseName(m.courseId))}</span>
        <span>${m.tag ? esc(m.tag) : "未分类"}</span>
        <span>${fmt(m.createdAt)}</span>
      </div>
      <span class="sargs">${esc(m.preview || "")}</span>
    </li>`).join("");

  ul.querySelectorAll("li").forEach((li) => {
    li.onclick = () => showMaterial(li.dataset.id);
  });
}

async function showMaterial(id) {
  try {
    const m = await api(`/api/materials/${id}`);
    $("#material-detail").classList.remove("hidden");
    $("#mat-title").textContent = m.title;
    $("#mat-content").textContent = m.content || "（无正文）";
  } catch (e) {
    toast(e.message, true);
  }
}

function switchTab(tab) {
  state.tab = tab;
  const isTasks = tab === "tasks";
  $("#task-list").classList.toggle("hidden", !isTasks);
  $("#task-add").classList.toggle("hidden", !isTasks);
  $("#task-chips").classList.toggle("hidden", !isTasks);
  $("#material-pane").classList.toggle("hidden", isTasks);
  $("#tab-tasks").classList.toggle("active", isTasks);
  $("#tab-mats").classList.toggle("active", !isTasks);
  if (!isTasks) renderMaterials();
}

/* ---------------- 渲染：操作历史 ---------------- */

function renderOps() {
  $("#op-count").textContent = state.ops.length;
  const ul = $("#op-list");

  if (!state.ops.length) {
    ul.innerHTML = `<div class="empty">还没有操作记录</div>`;
    return;
  }

  ul.innerHTML = state.ops.map((op) => {
    const done = !!op.revertedAt;
    return `
    <li>
      <div class="oprow">
        <span class="optool ${done ? "opdone" : ""}">${esc(op.tool)}</span>
        <span class="optime">${fmt(op.createdAt)}</span>
        ${done
          ? `<span class="tag">已撤销</span>`
          : `<button class="btn small danger" data-op="${op.id}">撤销</button>`}
      </div>
    </li>`;
  }).join("");

  ul.querySelectorAll("button[data-op]").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api(`/api/operations/${btn.dataset.op}/revert`, { method: "POST" });
        toast("已撤销，数据回到执行前");
        await loadAll();
      } catch (e) {
        toast(e.message, true);
        btn.disabled = false;
      }
    };
  });
}

/* ---------------- 计划卡片 ---------------- */

function toolMeta(name) {
  return state.tools[name] || { readonly: false, requiresConfirm: false, describe: name };
}

function renderPlan(plan) {
  state.plan = plan;
  const card = $("#plan-card");
  card.classList.remove("hidden");

  $("#plan-intent").textContent = plan.intent || "";

  const clarify = $("#plan-clarify");
  if (plan.clarify && plan.clarify.length) {
    clarify.classList.remove("hidden");
    clarify.innerHTML = "<b>需要补充信息：</b>" + plan.clarify.map((q) => `<div>· ${esc(q)}</div>`).join("");
  } else {
    clarify.classList.add("hidden");
  }

  $("#plan-steps").innerHTML = plan.steps.map((s, i) => {
    const meta = toolMeta(s.tool);
    const flags = [
      meta.readonly ? `<span class="tag">只读</span>` : `<span class="tag wait">写操作</span>`,
      meta.requiresConfirm ? `<span class="tag wait">需确认</span>` : "",
    ].join(" ");
    return `
    <li>
      <span class="stool">${esc(s.tool)}</span>${flags}
      <span class="sreason">${esc(s.reason || "")}</span>
      <span class="sargs">${esc(JSON.stringify(s.args ?? {}))}</span>
    </li>`;
  }).join("");

  // 有歧义就不让执行
  $("#btn-execute").disabled = !!(plan.clarify && plan.clarify.length);
  $("#run-card").classList.add("hidden");
}

function clearPlan() {
  state.plan = null;
  state.runId = null;
  state.awaiting = null;
  $("#plan-card").classList.add("hidden");
  $("#run-card").classList.add("hidden");
}

/* ---------------- 执行结果 ---------------- */

function renderRun(result) {
  state.runId = result.runId;
  state.awaiting = result.awaiting || null;

  const card = $("#run-card");
  card.classList.remove("hidden");

  const st = $("#run-status");
  st.textContent = statusText[result.status] || result.status;
  st.className = "tag " + (result.status === "DONE" || result.status === "REVERTED"
    ? "good" : result.status === "PARTIAL" || result.status === "AWAITING_CONFIRM" ? "wait" : "");

  $("#run-steps").innerHTML = result.steps.map((s) => {
    const t = statusText[s.status] || s.status;
    const opTag = s.result && s.result.opId ? `<span class="tag good">可撤销</span>` : "";
    return `
    <li>
      <span class="stool">${esc(s.tool)}</span>
      <span class="st st-${s.status}">${esc(t)}</span>
      ${opTag}
      <span class="sargs">${esc(JSON.stringify(s.result ?? {}))}</span>
      ${s.error ? `<span class="sargs" style="color:#d64545">${esc(s.error)}</span>` : ""}
    </li>`;
  }).join("");

  // 等待确认
  const box = $("#await-box");
  if (result.awaiting) {
    box.classList.remove("hidden");
    $("#await-desc").textContent =
      `第 ${result.awaiting.idx} 步 · ${result.awaiting.tool} · ${result.awaiting.reason || ""}`;
  } else {
    box.classList.add("hidden");
  }

  // 撤销按钮：执行过才显示
  const undoBtn = $("#btn-undo");
  const executed = result.steps.some((s) => s.status === "DONE" || s.status === "FAILED");
  undoBtn.classList.toggle("hidden", !executed || result.status === "REVERTED");

  $("#run-summary").textContent =
    `完成 ${result.done} 步` +
    (result.failed ? `，失败 ${result.failed} 步` : "") +
    (result.error ? `｜${result.error}` : "");
}

/* ---------------- 数据加载 ---------------- */

async function loadCourses() {
  state.courses = await api("/api/courses");
  renderCourses();
}

async function loadTasks() {
  state.tasks = await api("/api/tasks");
  renderTasks();
}

async function loadTools() {
  const list = await api("/api/tools");
  state.tools = Object.fromEntries(list.map((t) => [t.name, t]));
}

async function loadOps() {
  state.ops = await api("/api/operations");
  renderOps();
}

async function loadMaterials() {
  state.materials = await api("/api/materials");
  if (state.tab === "mats") renderMaterials();
}

async function loadAll() {
  await Promise.all([loadCourses(), loadTasks(), loadTools(), loadOps(), loadMaterials()]);
  const dot = $("#conn");
  dot.className = "dot ok";
  dot.title = "后端正常";
}

/* ---------------- 事件 ---------------- */

$("#btn-refresh").onclick = async () => {
  try { await loadAll(); toast("已刷新"); } catch (e) { toast(e.message, true); }
};

document.querySelectorAll(".chip").forEach((chip) => {
  chip.onclick = () => {
    document.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.filter = chip.dataset.filter;
    renderTasks();
  };
});

$("#tab-tasks").onclick = () => switchTab("tasks");
$("#tab-mats").onclick = () => switchTab("mats");

$("#btn-mat-search").onclick = () => {
  state.matQ = $("#mat-q").value.trim();
  renderMaterials();
};

$("#mat-q").onkeydown = (e) => {
  if (e.key === "Enter") {
    state.matQ = $("#mat-q").value.trim();
    renderMaterials();
  }
};

$("#btn-mat-close").onclick = () => $("#material-detail").classList.add("hidden");

$("#btn-add").onclick = async () => {
  const title = $("#new-title").value.trim();
  const courseId = $("#new-course").value;
  const priority = Number($("#new-priority").value);
  if (!title) return toast("先写个标题", true);
  if (!courseId) return toast("先选一门课", true);
  try {
    await api("/api/tools/create_task", {
      method: "POST",
      body: JSON.stringify({ courseId, title, priority }),
    });
    $("#new-title").value = "";
    toast("已创建");
    await loadAll();
  } catch (e) { toast(e.message, true); }
};

$("#btn-plan").onclick = async () => {
  const text = $("#ask-input").value.trim();
  if (!text) return toast("先说一句话", true);

  const btn = $("#btn-plan");
  const hint = $("#ask-state");
  btn.disabled = true;
  hint.textContent = "思考中…";

  try {
    const plan = await api("/api/agent/plan", { method: "POST", body: JSON.stringify({ text }) });
    renderPlan(plan);
    hint.textContent = `共 ${plan.steps.length} 步`;
  } catch (e) {
    hint.textContent = "";
    toast(e.message, true);
  } finally {
    btn.disabled = false;
  }
};

$("#btn-execute").onclick = async () => {
  if (!state.plan) return;
  const btn = $("#btn-execute");
  btn.disabled = true;
  try {
    const text = $("#ask-input").value.trim();
    const created = await api("/api/runs", {
      method: "POST",
      body: JSON.stringify({ input: text, plan: state.plan }),
    });
    const result = await api(`/api/runs/${created.runId}/execute`, { method: "POST" });
    renderRun(result);
    await loadAll();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
  }
};

$("#btn-confirm").onclick = async () => {
  if (!state.runId || !state.awaiting) return;
  const btn = $("#btn-confirm");
  btn.disabled = true;
  try {
    const result = await api(
      `/api/runs/${state.runId}/steps/${state.awaiting.stepId}/confirm`,
      { method: "POST" },
    );
    renderRun(result);
    toast("已确认，继续执行");
    await loadAll();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
  }
};

$("#btn-skip").onclick = async () => {
  if (!state.runId || !state.awaiting) return;
  try {
    const result = await api(
      `/api/runs/${state.runId}/steps/${state.awaiting.stepId}/skip`,
      { method: "POST" },
    );
    renderRun(result);
    toast("已跳过这一步");
    await loadAll();
  } catch (e) { toast(e.message, true); }
};

$("#btn-undo").onclick = async () => {
  if (!state.runId) return;
  const btn = $("#btn-undo");
  btn.disabled = true;
  try {
    const r = await api(`/api/runs/${state.runId}/undo`, { method: "POST" });
    toast(`已撤销 ${r.revertedCount} 步` + (r.allReverted ? "，数据已回到执行前" : "，部分未撤销"));
    const detail = await api(`/api/runs/${state.runId}`);
    renderRun({
      runId: state.runId,
      status: detail.status,
      done: 0,
      failed: 0,
      error: null,
      awaiting: null,
      steps: detail.steps.map((s) => ({
        stepId: s.id, idx: s.idx, tool: s.tool, status: s.status,
        result: s.result, error: s.error,
      })),
    });
    await loadAll();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
  }
};

$("#btn-discard").onclick = () => { clearPlan(); toast("已放弃计划"); };

/* ---------------- 启动 ---------------- */

(async function boot() {
  try {
    await loadAll();
  } catch (e) {
    const dot = $("#conn");
    dot.className = "dot bad";
    dot.title = "后端未连接";
    toast("连不上后端：" + e.message, true);
  }
})();
