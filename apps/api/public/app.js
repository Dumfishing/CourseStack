// 课栈 CourseStack · 前端（原生 JS，无构建）
// 接口：/api/courses /api/tasks /api/materials /api/materials/:id /api/materials/:id/chunks
//       /api/slots /api/reports /api/tools /api/operations /api/ask
//       DELETE /api/tasks/:id（手动删除，留快照可撤销）
//       /api/agent/plan /api/runs /api/runs/:id/execute
//       /api/runs/:id/steps/:stepId/{confirm,skip} /api/runs/:id/undo

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const state = {
  courses: [],
  tasks: [],
  tools: {},
  ops: [],
  materials: [],
  slots: [],
  reports: [],
  runs: [],
  filter: "all",
  activeCourse: null,
  view: "overview",
  slotView: "list",
  weekOffset: 0,
  matQ: "",
  plan: null,
  runId: null,
  awaiting: null,
  currentMaterialId: null,
  detailTab: "content",
};

/* ---------------- 基础 ---------------- */

async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(path, {
      headers: { "Content-Type": "application/json; charset=utf-8" },
      ...options,
    });
  } catch {
    throw new Error("连不上后端服务，请确认后端已经启动");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) {
    const e = body.error || {};
    const err = new Error(
      e.message ? `${e.message}${e.hint ? "（" + e.hint + "）" : ""}` : `请求失败（HTTP ${res.status}）`,
    );
    err.hint = e.hint || "";
    throw err;
  }
  return body.data;
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const pad2 = (n) => String(n).padStart(2, "0");

function fmt(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// 只需要日期时（报告区间、生成日期等）用这个：2026年12月14日
function fmtDateCn(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

// 旧报告正文里可能还有 ISO 时间串，展示时也转成年月日
function humanizeReportText(text) {
  return String(text ?? "").replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/g, (m) => fmtDateCn(m));
}

// 把模型返回的 usage 翻成一行人话
function fmtUsage(u) {
  if (!u || typeof u !== "object") return "";
  const inp = u.prompt_tokens ?? u.input_tokens ?? null;
  const out = u.completion_tokens ?? u.output_tokens ?? null;
  const total = u.total_tokens ?? (inp != null && out != null ? inp + out : null);
  if (inp == null && out == null && total == null) return "";
  const parts = [];
  if (inp != null) parts.push(`输入 ${inp}`);
  if (out != null) parts.push(`输出 ${out}`);
  if (total != null) parts.push(`共 ${total}`);
  const cacheHit = u.prompt_cache_hit_tokens;
  if (typeof cacheHit === "number" && cacheHit > 0) parts.push(`缓存命中 ${cacheHit}`);
  return `本次 Token：${parts.join(" · ")}`;
}

function dueLabel(iso) {
  if (!iso) return "未设置截止";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day1 = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((day1 - day0) / 86400000);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (diff < 0) return `已过期 ${fmt(d)}`;
  if (diff === 0) return `今天 ${hm}`;
  if (diff === 1) return `明天 ${hm}`;
  return fmt(d);
}

const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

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

const courseName = (id) => state.courses.find((c) => c.id === id)?.name ?? "未归类";
const courseColor = (id) => state.courses.find((c) => c.id === id)?.color ?? "#9AA4B2";
const pText = (p) => (p === 1 ? "高" : p === 3 ? "低" : "中");
const extClass = (ext) => "ext-" + String(ext || "").toLowerCase();

/* ---------------- 导航 ---------------- */

const viewTitles = { overview: "总览", tasks: "作业", materials: "资料", slots: "日程", reports: "报告" };

function switchView(view, fromHash = false) {
  state.view = view;
  $$(".view").forEach((el) => el.classList.toggle("hidden", el.id !== "view-" + view));
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  $("#view-title").textContent = viewTitles[view] || view;
  if (!fromHash) history.replaceState(null, "", "#" + view);
  if (view === "overview") renderOverview();
  if (view === "tasks") renderTasks();
  if (view === "materials") renderMaterials();
  if (view === "slots") renderSlots();
  if (view === "reports") renderReports();
  $(".main").scrollTop = 0;
}

/* ---------------- 渲染：导航计数 ---------------- */

function renderNavCounts() {
  $("#nav-tasks-count").textContent = state.tasks.filter((t) => t.status !== "DONE").length;
  $("#nav-mats-count").textContent = state.materials.length;
  $("#nav-slots-count").textContent = state.slots.length;
  $("#nav-reports-count").textContent = state.reports.length;
}

/* ---------------- 渲染：总览 ---------------- */

function renderKpi() {
  const todo = state.tasks.filter((t) => t.status !== "DONE").length;
  const done = state.tasks.length - todo;
  const kpis = [
    { label: "待办作业", value: todo, hint: `已完成 ${done} 条`, cls: "blue" },
    { label: "课程资料", value: state.materials.length, hint: "来自本地解析", cls: "green" },
    { label: "日程", value: state.slots.length, hint: "已确认的时间块", cls: "warn" },
    { label: "报告", value: state.reports.length, hint: "AI 生成", cls: "" },
  ];
  $("#kpi-row").innerHTML = kpis
    .map((k) => `<div class="kpi ${k.cls}"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div><div class="kpi-hint">${k.hint}</div></div>`)
    .join("");
}

function renderFocus() {
  const now = new Date();
  $("#focus-date").textContent = `${fmtDateCn(now)} ${weekday[now.getDay()]}`;
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  // 今天要交的作业
  const todayDue = state.tasks.filter((t) => {
    if (t.status === "DONE" || !t.dueAt) return false;
    const d = new Date(t.dueAt);
    return d.getFullYear() === day0.getFullYear() && d.getMonth() === day0.getMonth() && d.getDate() === day0.getDate();
  });
  // 今天的日程
  const todaySlots = state.slots.filter((s) => {
    const d = new Date(s.startAt);
    return d.getFullYear() === day0.getFullYear() && d.getMonth() === day0.getMonth() && d.getDate() === day0.getDate();
  }).sort((a, b) => new Date(a.startAt) - new Date(b.startAt));

  const col = (title, items, emptyText) => {
    const html = items.length
      ? items.map((it) => it.html).join("")
      : `<div class="focus-empty">${emptyText}</div>`;
    return `<div class="focus-col"><div class="focus-col-title">${title}</div>${html}</div>`;
  };

  const dueItems = todayDue.map((t) => {
    const hm = t.dueAt ? `${pad2(new Date(t.dueAt).getHours())}:${pad2(new Date(t.dueAt).getMinutes())}` : "";
    return {
      html: `<div class="focus-item" data-goto="tasks">
        <span class="focus-ico todo">📌</span>
        <div class="focus-main"><div class="focus-title">${esc(t.title)}</div><div class="focus-meta">${esc(courseName(t.courseId))} · ${hm} 截止</div></div>
      </div>`,
    };
  });

  const slotItems = todaySlots.map((s) => {
    const d = new Date(s.startAt);
    const e = new Date(s.endAt);
    const t = state.tasks.find((x) => x.id === s.taskId);
    return {
      html: `<div class="focus-item" data-goto="slots">
        <span class="focus-ico slot">🕐</span>
        <div class="focus-main"><div class="focus-title">${esc(s.title || (t ? t.title : "日程"))}</div><div class="focus-meta">${pad2(d.getHours())}:${pad2(d.getMinutes())}–${pad2(e.getHours())}:${pad2(e.getMinutes())}</div></div>
      </div>`,
    };
  });

  // 即将到期（未来 3 天，非今天）
  const upcoming = state.tasks
    .filter((t) => {
      if (t.status === "DONE" || !t.dueAt) return false;
      const d = new Date(t.dueAt);
      const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - day0) / 86400000);
      return diff > 0 && diff <= 3;
    })
    .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))
    .slice(0, 3);
  const upcomingItems = upcoming.map((t) => ({
    html: `<div class="focus-item" data-goto="tasks">
      <span class="focus-ico done">✅</span>
      <div class="focus-main"><div class="focus-title">${esc(t.title)}</div><div class="focus-meta">${esc(dueLabel(t.dueAt))}</div></div>
    </div>`,
  }));

  const body =
    col("今天要交", dueItems, "今天没有截止的作业 🎉") +
    col("今天的日程", slotItems, "今天还没有安排日程") +
    col("未来 3 天到期", upcomingItems, "近 3 天没有到期作业");

  $("#focus-body").innerHTML = body;
  $("#focus-body").querySelectorAll(".focus-item").forEach((it) => {
    it.onclick = () => switchView(it.dataset.goto);
  });
}

function renderOverview() {
  const now = new Date();
  $("#today-line").textContent = `TODAY · ${fmtDateCn(now)} ${weekday[now.getDay()]}`;
  const h = now.getHours();
  $("#greet").textContent = h < 6 ? "夜深了，同学。" : h < 12 ? "同学，上午好。" : h < 18 ? "同学，下午好。" : "同学，晚上好。";
  $("#tip-mats").textContent = state.materials.length;
  renderFocus();

  // 即将到期
  const due = state.tasks
    .filter((t) => t.status !== "DONE")
    .sort((a, b) => {
      const ta = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
      const tb = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
      return ta - tb;
    })
    .slice(0, 5);
  const dueEl = $("#overview-due");
  if (!due.length) {
    dueEl.innerHTML = `<div class="empty">暂时没有待办作业，放松一下。</div>`;
  } else {
    dueEl.innerHTML = due.map((t) => {
      const p = t.priority || 2;
      const overdue = t.dueAt && new Date(t.dueAt).getTime() < now.getTime();
      return `<li class="due-item ${overdue ? "overdue" : ""}">
        <span class="due-dot p${p}"></span>
        <div class="due-main">
          <div class="due-title">${esc(t.title)}</div>
          <div class="due-meta">${esc(courseName(t.courseId))} · ${esc(dueLabel(t.dueAt))}</div>
        </div>
        <span class="tag p${p}">${pText(p)}</span>
      </li>`;
    }).join("");
    dueEl.querySelectorAll("li").forEach((li) => { li.onclick = () => switchView("tasks"); });
  }

  // 日程
  const slots = state.slots.slice(0, 4);
  const slotEl = $("#overview-slots");
  if (!slots.length) {
    slotEl.innerHTML = `<div class="empty">还没有日程。让 AI 说一句「把作业排到周六下午」。</div>`;
  } else {
    slotEl.innerHTML = slots.map((s) => {
      const d = new Date(s.startAt);
      const e = new Date(s.endAt);
      const t = state.tasks.find((x) => x.id === s.taskId);
      return `<li class="slot-item">
        <span class="slot-date">${fmtDateCn(d)}</span>
        <div class="due-main">
          <div class="slot-title">${esc(s.title || (t ? t.title : "日程"))}</div>
          <div class="slot-time">${pad2(d.getHours())}:${pad2(d.getMinutes())}–${pad2(e.getHours())}:${pad2(e.getMinutes())}${t ? " · " + esc(t.title) : ""}</div>
        </div>
      </li>`;
    }).join("");
  }

  // 最近资料
  const mats = state.materials.slice(0, 4);
  const matEl = $("#overview-materials");
  if (!mats.length) {
    matEl.innerHTML = `<div class="empty">还没有资料</div>`;
  } else {
    matEl.innerHTML = mats.map((m) => `
      <button class="mini-mat" data-id="${m.id}">
        <span class="mm-ico ${extClass(m.ext)}">${esc((m.ext || "").toUpperCase())}</span>
        <span class="mm-title">${esc(m.title)}</span>
        <span class="mm-course">${esc(courseName(m.courseId))}</span>
      </button>`).join("");
    matEl.querySelectorAll(".mini-mat").forEach((b) => {
      b.onclick = async () => { switchView("materials"); await showMaterial(b.dataset.id); };
    });
  }
}

/* ---------------- 渲染：课程筛选 ---------------- */

function renderCourseFilters() {
  const build = (id, withAdd = false) => {
    const el = $("#" + id);
    if (!el) return;
    el.innerHTML =
      `<button class="cchip ${state.activeCourse ? "" : "active"}" data-course="">全部课程</button>` +
      state.courses.map((c) => `<button class="cchip ${state.activeCourse === c.id ? "active" : ""}" data-course="${c.id}"><span class="cdot" style="background:${esc(c.color || "#2F6BFF")}"></span>${esc(c.name)}</button>`).join("") +
      (withAdd ? `<button class="cchip" data-add-course="1">＋ 新增课程</button>` : "");
    el.querySelectorAll(".cchip").forEach((b) => {
      if (b.dataset.addCourse) {
        b.onclick = async () => {
          const name = (window.prompt("新课程名称，例如：操作系统") || "").trim();
          if (!name) return;
          try {
            await api("/api/tools/add_course", { method: "POST", body: JSON.stringify({ name }) });
            toast(`已新增课程「${name}」`);
            await loadAll();
          } catch (e) {
            toast(e.message, true);
          }
        };
        return;
      }
      b.onclick = () => {
        state.activeCourse = b.dataset.course || null;
        renderCourseFilters();
        renderTasks();
        renderMaterials();
      };
    });
  };
  build("task-course-chips");
  build("mat-course-chips", true);
}

/* ---------------- 渲染：作业 ---------------- */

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
    <li class="task-card">
      <input type="checkbox" data-id="${t.id}" ${done ? "checked" : ""} />
      <div style="flex:1;min-width:0">
        <div class="ttop">
          <span class="ttitle ${done ? "done" : ""}">${esc(t.title)}</span>
          <span class="tag p${p}">${pText(p)}</span>
        </div>
        <div class="tmeta">
          <span>${esc(courseName(t.courseId))}</span>
          <span>${esc(dueLabel(t.dueAt))}</span>
          <span>${t.source === "ai" ? "AI 创建" : "手动创建"}</span>
        </div>
      </div>
      <button class="task-del" data-del="${t.id}" title="删除作业（可在操作历史撤销）" aria-label="删除作业">✕</button>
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
        await loadAll();
      } catch (e) {
        toast(e.message, true);
        cb.checked = !cb.checked;
      }
    };
  });

  ul.querySelectorAll("button[data-del]").forEach((btn) => {
    btn.onclick = async () => {
      if (!window.confirm("确定删除这条作业吗？删除后可在左侧操作历史里撤销。")) return;
      try {
        await api(`/api/tasks/${btn.dataset.del}`, { method: "DELETE" });
        toast("作业已删除，可在操作历史撤销");
        await loadAll();
      } catch (e) {
        toast(e.message, true);
      }
    };
  });
}

/* ---------------- 渲染：资料 ---------------- */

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
    <li class="mat-card ${state.currentMaterialId === m.id ? "selected" : ""}" data-id="${m.id}">
      <span class="mat-ico ${extClass(m.ext)}">${esc((m.ext || "").toUpperCase())}</span>
      <div class="mat-main">
        <div class="mat-title">${esc(m.title)}</div>
        <div class="mat-meta"><span>${esc(courseName(m.courseId))}</span><span>${m.tag ? esc(m.tag) : "未分类"}</span></div>
        <p class="mat-preview">${esc(m.preview || "")}</p>
      </div>
    </li>`).join("");

  ul.querySelectorAll("li").forEach((li) => {
    li.onclick = () => showMaterial(li.dataset.id);
  });
}

function setDetailTab(tab) {
  state.detailTab = tab;
  $("#dtab-content").classList.toggle("active", tab === "content");
  $("#dtab-chunks").classList.toggle("active", tab === "chunks");
  $("#mat-content").classList.toggle("hidden", tab !== "content");
  $("#mat-chunks").classList.toggle("hidden", tab !== "chunks");
}

async function showMaterial(id) {
  try {
    const m = await api(`/api/materials/${id}`);
    state.currentMaterialId = m.id;
    $("#material-detail").classList.remove("hidden");
    $("#mat-title").textContent = m.title;
    $("#mat-meta").textContent = `${courseName(m.courseId)} · ${(m.ext || "").toUpperCase()} · ${m.tag || "未分类"}`;
    $("#mat-content").textContent = m.content || "（无正文）";
    setDetailTab("content");
    $("#ask-answer").classList.add("hidden");

    // 手动修改所属课程
    const sel = $("#mat-course-sel");
    sel.innerHTML = state.courses
      .map((c) => `<option value="${c.id}">${esc(c.name)}</option>`)
      .join("");
    sel.value = m.courseId;
    $("#btn-mat-move").onclick = async () => {
      const target = sel.value;
      if (!target || target === m.courseId) {
        toast("请选择另一门课程");
        return;
      }
      const btn = $("#btn-mat-move");
      btn.disabled = true;
      try {
        await api("/api/tools/move_material", {
          method: "POST",
          body: JSON.stringify({ materialId: m.id, courseId: target }),
        });
        toast(`已移到「${courseName(target)}」`);
        await loadAll();
        await showMaterial(m.id);
      } catch (e) {
        toast(e.message, true);
        btn.disabled = false;
      }
    };

    renderMaterials();

    try {
      const chunks = await api(`/api/materials/${id}/chunks`);
      const list = $("#mat-chunk-list");
      if (chunks && chunks.length) {
        list.innerHTML = chunks
          .map((c) => `<div class="chunk"><span class="clabel">${esc(c.label)}</span><span class="ctext">${esc(c.text)}</span></div>`)
          .join("");
        $("#dtab-chunks").textContent = `原文分块（${chunks.length} 段）`;
      } else {
        list.innerHTML = `<div class="empty">这份资料没有分块</div>`;
        $("#dtab-chunks").textContent = "原文分块";
      }
    } catch { /* 没有分块不影响正文查看 */ }
  } catch (e) {
    toast(e.message, true);
  }
}

async function askAboutMaterial() {
  const q = $("#ask-q").value.trim();
  if (!q) return toast("先输入问题", true);
  const box = $("#ask-answer");
  const pre = $("#ask-answer-text");
  box.classList.remove("hidden");
  pre.textContent = "思考中…";
  $("#ask-usage").classList.add("hidden");
  try {
    const data = await api("/api/ask", {
      method: "POST",
      body: JSON.stringify({ question: q, materialId: state.currentMaterialId || undefined }),
    });
    let text = data.answer || "";
    if (data.citations && data.citations.length) {
      text += "\n\n引用：\n" + data.citations.map((c) => `· [${c.label || c.title}] ${c.excerpt}`).join("\n");
    }
    if (data.hits && data.hits.length) {
      text += "\n\n参考片段：\n" + data.hits.map((h) => `· 《${h.title}》${h.label ? " " + h.label : ""}`).join("\n");
    }
    pre.textContent = text;
    const usageEl = $("#ask-usage");
    if (usageEl) {
      const usageText = fmtUsage(data.usage);
      usageEl.textContent = usageText;
      usageEl.classList.toggle("hidden", !usageText);
    }
  } catch (e) {
    const msg = String(e.message || "问答失败");
    const m = msg.match(/^(.*?)（(.*)）$/s);
    pre.innerHTML = m
      ? `<span class="err-red">${esc(m[1])}</span>（${esc(m[2])}）`
      : `<span class="err-red">${esc(msg)}</span>`;
    $("#ask-usage").classList.add("hidden");
  }
}

/* ---------------- 渲染：日程 / 报告 ---------------- */

function renderSlots() {
  const ul = $("#slot-list");
  const week = $("#week-grid");
  const mode = state.slotView;
  ul.classList.toggle("hidden", mode !== "list");
  week.classList.toggle("hidden", mode !== "week");
  const nav = $("#week-nav");
  if (nav) nav.classList.toggle("hidden", mode !== "week");

  if (!state.slots.length) {
    ul.innerHTML = `<div class="empty">还没有日程。让 AI 说一句「给作业排个时间」试试。</div>`;
    if (mode === "week") week.innerHTML = `<div class="empty">还没有日程，周视图为空。</div>`;
    return;
  }

  if (mode === "list") {
    ul.innerHTML = state.slots.map((s) => {
      const d = new Date(s.startAt);
      const e = new Date(s.endAt);
      const t = state.tasks.find((x) => x.id === s.taskId);
      const dateTxt = Number.isNaN(d.getTime())
        ? esc(s.startAt)
        : `${fmtDateCn(d)} ${weekday[d.getDay()]}`;
      const timeTxt = Number.isNaN(d.getTime()) ? "" : `${pad2(d.getHours())}:${pad2(d.getMinutes())}–${pad2(e.getHours())}:${pad2(e.getMinutes())}`;
      return `
      <li class="slot-card">
        <div class="slot-card-top">
          <span class="slot-time-badge">${esc(dateTxt)}${timeTxt ? " " + timeTxt : ""}</span>
          <span class="report-title">${esc(s.title || (t ? t.title : "日程"))}</span>
        </div>
        <div class="tmeta">${t ? `<span>关联作业：${esc(t.title)}</span>` : "<span>无关联作业</span>"}<span>创建于 ${fmt(s.createdAt)}</span></div>
      </li>`;
    }).join("");
    return;
  }

  renderWeekGrid(week);
}

/* ---------------- 周视图：一周七天的时间格 ---------------- */

function renderWeekGrid(week) {
  const now = new Date();
  const offset = state.weekOffset || 0;
  const start = new Date(now);
  const dow = (now.getDay() + 6) % 7; // 周一=0 … 周日=6
  start.setDate(now.getDate() - dow + offset * 7);
  start.setHours(0, 0, 0, 0);

  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    days.push(d);
  }

  const START_H = 7;            // 视图起点 07:00
  const END_H = 23;             // 视图终点 23:00（不含）
  const HOUR_H = 44;            // 每小时像素高度
  const VIS_FROM = START_H * 60;
  const VIS_TO = END_H * 60;
  const BOARD_H = (END_H - START_H) * HOUR_H;
  const HOURS = Array.from({ length: END_H - START_H }, (_, i) => START_H + i);
  const dayNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

  const dayHead = days
    .map((d, i) => {
      const isToday = d.toDateString() === now.toDateString();
      return `<div class="wk-dayhead ${isToday ? "today" : ""}">${dayNames[i]}<span>${d.getMonth() + 1}/${d.getDate()}</span>${isToday ? '<em>今天</em>' : ""}</div>`;
    })
    .join("");

  // 左侧：每一行是一个「时间段」07:00–08:00
  const axis = HOURS.map((h) =>
    `<div class="wk-hour ${h === now.getHours() ? "now" : ""}" style="height:${HOUR_H}px"><b>${pad2(h)}:00</b><span>–${pad2(h + 1)}:00</span></div>`
  ).join("");

  // 每天一列：横线是背景，日程按真实起止时间绝对定位成一整块（跨小时盖过横线）
  const cols = days.map((d) => {
    const isToday = d.toDateString() === now.toDateString();
    const next = new Date(d);
    next.setDate(d.getDate() + 1);
    const items = [];
    state.slots.forEach((s) => {
      const a = new Date(s.startAt);
      const b = s.endAt ? new Date(s.endAt) : new Date(a.getTime() + 3600000);
      if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return;
      if (!(a < next && b > d)) return; // 不在这一天
      let from = a.getHours() * 60 + a.getMinutes();
      let to = b.getHours() * 60 + b.getMinutes();
      if (to <= from) to += 1440; // 跨零点
      from = Math.max(from, VIS_FROM);
      to = Math.min(to, VIS_TO);
      if (to <= from) return;
      const tt = state.tasks.find((x) => x.id === s.taskId);
      items.push({
        s: from, e: to,
        top: ((from - VIS_FROM) / 60) * HOUR_H,
        height: Math.max(((to - from) / 60) * HOUR_H, 20),
        title: s.title || (tt ? tt.title : "日程"),
        range: `${pad2(a.getHours())}:${pad2(a.getMinutes())}–${pad2(b.getHours())}:${pad2(b.getMinutes())}`,
      });
    });
    // 同列重叠的日程并排显示
    const lanesEnd = [];
    items.sort((x, y) => x.s - y.s || x.e - y.e).forEach((ev) => {
      let lane = lanesEnd.findIndex((end) => end <= ev.s);
      if (lane < 0) { lane = lanesEnd.length; lanesEnd.push(ev.e); }
      else lanesEnd[lane] = ev.e;
      ev.lane = lane;
    });
    const laneCount = Math.max(lanesEnd.length, 1);
    const blocks = items.map((ev) => {
      const w = 100 / laneCount;
      return `<div class="wk-event" style="top:${ev.top}px;height:${ev.height}px;left:calc(${ev.lane * w}% + 2px);width:calc(${w}% - 4px)" title="${esc(ev.title)} · ${esc(ev.range)}">
        <span class="wk-ev-time">${esc(ev.range)}</span>
        <span class="wk-ev-title">${esc(ev.title)}</span>
      </div>`;
    }).join("");
    return `<div class="wk-col ${isToday ? "today" : ""}" style="height:${BOARD_H}px;background-size:100% ${HOUR_H}px">${blocks}</div>`;
  }).join("");

  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowLine =
    offset === 0 && nowMin >= VIS_FROM && nowMin < VIS_TO
      ? `<div class="wk-nowline" style="top:${((nowMin - VIS_FROM) / 60) * HOUR_H}px"><span>${pad2(now.getHours())}:${pad2(now.getMinutes())}</span></div>`
      : "";

  week.innerHTML = `
    <div class="week-board">
      <div class="week-head"><div class="wk-corner">时间</div>${dayHead}</div>
      <div class="week-body">
        <div class="wk-axis">${axis}</div>
        <div class="wk-cols">${cols}${nowLine}</div>
      </div>
    </div>`;

  const label = $("#week-label");
  if (label) {
    const a = days[0];
    const b = days[6];
    label.textContent = `${fmtDateCn(a)} – ${fmtDateCn(b)}${offset === 0 ? "（本周）" : ""}`;
  }
}

function renderReports() {
  const ul = $("#report-list");
  if (!state.reports.length) {
    ul.innerHTML = `<div class="empty">还没有报告。让 AI 说一句「生成本周的学习报告」试试。</div>`;
    return;
  }
  ul.innerHTML = state.reports.map((r) => `
    <li class="report-card" data-id="${r.id}">
      <div class="ttop">
        <span class="report-title">${r.kind === "review" ? "复习清单" : "学习周报"}</span>
        <span class="tag blue">区间 ${esc(fmtDateCn(r.fromAt))} ~ ${esc(fmtDateCn(r.toAt))}</span>
      </div>
      <div class="tmeta"><span>生成于 ${fmtDateCn(r.createdAt)}</span></div>
      <p class="report-preview">${esc(humanizeReportText(r.content).slice(0, 120))}</p>
    </li>`).join("");
  ul.querySelectorAll("li").forEach((li) => {
    li.onclick = () => {
      const r = state.reports.find((x) => x.id === li.dataset.id);
      if (!r) return;
      $("#report-detail").classList.remove("hidden");
      $("#report-title").textContent = `${r.kind === "review" ? "复习清单" : "学习周报"}（${fmtDateCn(r.fromAt)} ~ ${fmtDateCn(r.toAt)}）`;
      $("#report-content").textContent = humanizeReportText(r.content) || "（无内容）";
      $("#report-detail").scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
  });
}

/* ---------------- 渲染：操作历史（侧栏） ---------------- */

function parseSafe(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

const OP_STATUS_CN = { TODO: "待办", DOING: "进行中", DONE: "已完成" };
const OP_PRIO_CN = { 1: "高", 2: "中", 3: "低" };

function opSummary(op) {
  const b = parseSafe(op.before) || {};
  const a = parseSafe(op.after) || {};
  const T = (id) => state.tasks.find((x) => x.id === id);
  const M = (id) => state.materials.find((x) => x.id === id);
  const S = (id) => state.slots.find((x) => x.id === id);
  const R = (id) => state.reports.find((x) => x.id === id);
  const taskTitle = (id) => T(id)?.title || "（已删除的作业）";
  const matTitle = (id) => M(id)?.title || "（已删除的资料）";
  const courseOf = (id) => (id ? courseName(id) : "—");
  switch (op.tool) {
    case "add_course": return `新增课程「${a.name || "—"}」`;
    case "rename_course": return `课程改名：「${b.name || "—"}」→「${a.name || "—"}」`;
    case "delete_course": return `删除课程「${b.name || a.name || "—"}」`;
    case "create_task": return `新建作业「${a.title || T(a.taskId)?.title || "—"}」`;
    case "delete_task": return `删除作业「${b.title || "—"}」`;
    case "set_task_status": return `作业「${taskTitle(a.taskId || b.id)}」→ ${OP_STATUS_CN[a.status] || a.status || "—"}`;
    case "update_task": {
      const t = T(b.id) || {};
      const parts = [];
      const nTitle = a.title ?? t.title;
      const nDue = a.dueAt ?? t.dueAt;
      const nPrio = a.priority ?? t.priority;
      const nCourse = a.courseId ?? t.courseId;
      if (b.title !== nTitle) parts.push(`标题「${nTitle || "—"}」`);
      if (b.dueAt !== nDue) parts.push("改截止时间");
      if (b.priority !== nPrio) parts.push(`优先级${OP_PRIO_CN[nPrio] || ""}`);
      if (b.courseId !== nCourse) parts.push(`改到「${courseOf(nCourse)}」`);
      return `修改作业「${b.title || t.title || "—"}」${parts.length ? "：" + parts.join("、") : ""}`;
    }
    case "move_material": return `移动《${matTitle(a.materialId || b.id)}》→ ${courseOf(a.courseId || b.courseId)}`;
    case "rename_material": return `资料改名：「${b.title || "—"}」→「${a.title || "—"}」`;
    case "delete_material": return `删除资料《${b.material?.title || matTitle(a.materialId)}》`;
    case "create_schedule_slot": {
      const s = S(a.slotId) || {};
      const tid = a.taskId || s.taskId;
      return `安排日程${tid ? `：作业「${taskTitle(tid)}」` : ""}`;
    }
    case "update_schedule_slot": {
      const s = S(a.slotId) || {};
      const title = a.title ?? s.title ?? b.title;
      return `修改日程${title ? `「${title}」` : ""}`;
    }
    case "delete_schedule_slot": {
      const s = S(a.slotId) || {};
      const text = b.title || s.title || (b.startAt ? fmt(b.startAt) : "日程");
      return `取消日程「${text}」`;
    }
    case "generate_report": {
      const r = R(a.reportId);
      return `生成${r?.kind === "review" ? "复习清单" : "周报"}${a.summary ? `（${a.summary}）` : ""}`;
    }
    case "delete_report": {
      const r = R(a.reportId);
      return `删除报告${r ? `（${r.kind === "review" ? "复习清单" : "周报"}）` : ""}`;
    }
    default: return toolCn(op.tool);
  }
}

function opDetailRows(op) {
  const b = parseSafe(op.before) || {};
  const a = parseSafe(op.after) || {};
  const rows = [];
  const add = (label, bv, av) => {
    if (bv == null && av == null) return;
    rows.push({
      label,
      b: bv == null || bv === "" ? "—" : String(bv),
      a: av == null || av === "" ? "—" : String(av),
    });
  };
  const T = (id) => state.tasks.find((x) => x.id === id) || {};
  const M = (id) => state.materials.find((x) => x.id === id) || {};
  const S = (id) => state.slots.find((x) => x.id === id) || {};
  const R = (id) => state.reports.find((x) => x.id === id) || {};
  const st = (s) => OP_STATUS_CN[s] || s || "—";
  const pr = (p) => OP_PRIO_CN[p] || (p == null ? "—" : String(p));
  const due = (d) => (d ? fmt(d) : "未设置");
  const day = (d) => (d ? fmt(d) : "—");
  switch (op.tool) {
    case "add_course": add("课程", "—", a.name); break;
    case "rename_course": add("课程名", b.name, a.name); break;
    case "delete_course": add("课程", b.name, "已删除"); break;
    case "create_task": {
      const t = T(a.taskId);
      add("作业", "—", a.title ?? t.title);
      add("所属课程", "—", courseName(a.courseId ?? t.courseId));
      add("截止时间", "—", due(a.dueAt ?? t.dueAt));
      add("优先级", "—", pr(a.priority ?? t.priority));
      break;
    }
    case "delete_task":
      add("作业", b.title, "已删除");
      add("所属课程", courseName(b.courseId), "—");
      add("截止时间", due(b.dueAt), "—");
      add("优先级", pr(b.priority), "—");
      add("状态", st(b.status), "—");
      break;
    case "set_task_status": {
      const t = T(b.id) || T(a.taskId) || {};
      add("作业", t.title || "—", t.title || "—");
      add("状态", st(b.status), st(a.status));
      break;
    }
    case "update_task": {
      const t = T(b.id) || {};
      const nTitle = a.title ?? t.title;
      const nDue = a.dueAt ?? t.dueAt;
      const nPrio = a.priority ?? t.priority;
      const nCourse = a.courseId ?? t.courseId;
      add("作业", b.title || t.title, nTitle);
      if (b.dueAt !== nDue) add("截止时间", due(b.dueAt), due(nDue));
      if (b.priority !== nPrio) add("优先级", pr(b.priority), pr(nPrio));
      if (b.courseId !== nCourse) add("所属课程", courseName(b.courseId), courseName(nCourse));
      break;
    }
    case "move_material": {
      const m = M(a.materialId || b.id);
      add("资料", m.title || "—", m.title || "—");
      if ((a.courseId || b.courseId) && a.courseId !== b.courseId) add("所属课程", courseName(b.courseId), courseName(a.courseId));
      if (a.folderId !== b.folderId) add("文件夹", b.folderId || "—", a.folderId || "—");
      break;
    }
    case "rename_material": add("资料名", b.title, a.title); break;
    case "delete_material":
      add("资料", b.material?.title || "—", "已删除");
      add("所属课程", courseName(b.material?.courseId), "—");
      add("分块数", b.chunks?.length != null ? String(b.chunks.length) : "—", "—");
      break;
    case "create_schedule_slot": {
      const s = S(a.slotId);
      add("日程", "—", a.title ?? s.title ?? "（无标题）");
      add("关联作业", "—", T(a.taskId ?? s.taskId).title || "—");
      add("时间", "—", `${day(a.startAt ?? s.startAt)} – ${day(a.endAt ?? s.endAt)}`);
      break;
    }
    case "update_schedule_slot": {
      const s = S(a.slotId);
      add("日程", b.title ?? "—", a.title ?? s.title ?? b.title ?? "—");
      if (b.startAt !== (a.startAt ?? s.startAt)) add("开始时间", day(b.startAt), day(a.startAt ?? s.startAt));
      if (b.endAt !== (a.endAt ?? s.endAt)) add("结束时间", day(b.endAt), day(a.endAt ?? s.endAt));
      break;
    }
    case "delete_schedule_slot":
      add("日程", b.title || "（无标题）", "已取消");
      add("时间", `${day(b.startAt)} – ${day(b.endAt)}`, "—");
      break;
    case "generate_report": {
      const r = R(a.reportId);
      add("类型", "—", r?.kind === "review" ? "复习清单" : "周报");
      add("区间", "—", `${fmt(r?.fromAt)} – ${fmt(r?.toAt)}`);
      add("摘要", "—", a.summary);
      break;
    }
    case "delete_report": {
      const r = R(a.reportId);
      const kind = (b.kind || r?.kind) === "review" ? "复习清单" : "周报";
      add("报告", `${kind}（${fmt(b.fromAt)} – ${fmt(b.toAt)}）`, "已删除");
      break;
    }
    default: break;
  }
  return rows;
}

/* ---------------- 撤销二次确认（+ 今日不再提醒） ---------------- */

function undoDayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function undoSkippedToday() {
  try {
    return localStorage.getItem("courseStack.undoSkipDay") === undoDayKey();
  } catch {
    return false;
  }
}

let pendingUndoAction = null;

function askUndoConfirm(onConfirm) {
  if (undoSkippedToday()) {
    onConfirm();
    return;
  }
  pendingUndoAction = onConfirm;
  $("#undo-no-remind").checked = false;
  $("#undo-dialog").classList.remove("hidden");
}

function closeUndoDialog() {
  pendingUndoAction = null;
  $("#undo-dialog").classList.add("hidden");
}

$("#undo-confirm-ok").onclick = () => {
  if ($("#undo-no-remind").checked) {
    try {
      localStorage.setItem("courseStack.undoSkipDay", undoDayKey());
    } catch {
      /* localStorage 不可用时忽略，只影响"今日不再提醒" */
    }
  }
  const fn = pendingUndoAction;
  closeUndoDialog();
  if (fn) fn();
};
$("#undo-confirm-cancel").onclick = closeUndoDialog;
$("#undo-dialog").onclick = (ev) => {
  if (ev.target === $("#undo-dialog")) closeUndoDialog();
};

function openOpDetail(id) {
  const op = state.ops.find((x) => x.id === id);
  if (!op) return;
  const done = !!op.revertedAt;
  $("#op-modal-title").textContent = `${toolCn(op.tool)} · ${done ? "已撤销" : "可撤销"}`;
  const rows = opDetailRows(op);
  const table = rows.length
    ? `<table class="op-diff"><tr><th>项目</th><th>操作前</th><th>操作后</th></tr>` +
      rows.map((r) => `<tr><td class="opk">${esc(r.label)}</td><td class="old">${esc(r.b)}</td><td>${esc(r.a)}</td></tr>`).join("") +
      `</table>`
    : "";
  $("#op-modal-body").innerHTML = `
    <div class="op-summary">${esc(opSummary(op))}</div>
    <div class="op-time">${fmt(op.createdAt)} 操作${done ? ` · ${fmt(op.revertedAt)} 撤销` : ""}</div>
    ${table}
    <div class="op-note">撤销会把数据恢复成这次操作之前的样子。</div>
    <div class="op-actions">
      ${done ? `<span class="tag">已撤销</span>` : `<button class="btn primary small" id="op-modal-revert">撤销这次操作</button>`}
    </div>`;
  $("#op-modal").classList.remove("hidden");
  const rv = $("#op-modal-revert");
  if (rv) rv.onclick = () => {
    askUndoConfirm(async () => {
      rv.disabled = true;
      try {
        await api(`/api/operations/${op.id}/revert`, { method: "POST" });
        toast("已撤销，数据回到执行前");
        $("#op-modal").classList.add("hidden");
        await loadAll();
      } catch (e) {
        toast(e.message, true);
        rv.disabled = false;
      }
    });
  };
}

function renderOps() {
  $("#op-count").textContent = state.ops.length;
  const ul = $("#op-list");
  if (!state.ops.length) {
    ul.innerHTML = `<div class="empty">还没有操作记录</div>`;
    return;
  }
  ul.innerHTML = state.ops.slice(0, 30).map((op) => {
    const done = !!op.revertedAt;
    const label = opSummary(op);
    return `
    <li data-op-detail="${op.id}" title="点击查看详情">
      <div class="oprow">
        <div class="opmain">
          <span class="optext ${done ? "opdone" : ""}">${esc(label)}</span>
          <span class="optime">${fmt(op.createdAt)}</span>
        </div>
        ${done ? `<span class="tag">已撤销</span>` : `<button class="btn small danger" data-op="${op.id}">撤销</button>`}
      </div>
    </li>`;
  }).join("");

  ul.querySelectorAll("button[data-op]").forEach((btn) => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      askUndoConfirm(async () => {
        btn.disabled = true;
        try {
          await api(`/api/operations/${btn.dataset.op}/revert`, { method: "POST" });
          toast("已撤销，数据回到执行前");
          await loadAll();
        } catch (e) {
          toast(e.message, true);
          btn.disabled = false;
        }
      });
    };
  });

  ul.querySelectorAll("li[data-op-detail]").forEach((li) => {
    li.onclick = () => openOpDetail(li.dataset.opDetail);
  });
}

$("#op-modal-close").onclick = () => $("#op-modal").classList.add("hidden");
$("#op-modal").onclick = (ev) => {
  if (ev.target === $("#op-modal")) $("#op-modal").classList.add("hidden");
};

/* ---------------- 渲染：工具条 ---------------- */

// AI 可调用工具的中文短名（界面显示中文，英文原名放 title 里备查）
const TOOL_CN = {
  list_courses: "课程列表",
  add_course: "新增课程",
  rename_course: "改课程名",
  delete_course: "删除课程",
  search_materials: "搜索资料",
  read_material_text: "读资料正文",
  extract_todos: "提取作业",
  list_tasks: "作业列表",
  create_task: "新建作业",
  delete_task: "删除作业",
  set_task_status: "改作业状态",
  update_task: "改作业",
  move_material: "移动资料",
  rename_material: "改资料名",
  delete_material: "删除资料",
  list_schedule_slots: "查看日程",
  create_schedule_slot: "安排日程",
  update_schedule_slot: "改日程",
  delete_schedule_slot: "取消日程",
  generate_report: "生成周报",
  list_reports: "查看报告",
  delete_report: "删除报告",
};
const toolCn = (name) => TOOL_CN[name] || name;

function renderToolStrip() {
  const names = Object.keys(state.tools);
  const strip = $("#tool-strip");
  if (!names.length) { strip.innerHTML = ""; return; }
  strip.innerHTML = names.map((n) => {
    const t = state.tools[n];
    const cls = t.requiresConfirm ? "confirm" : t.readonly ? "read" : "write";
    const kind = t.requiresConfirm ? "需要你确认" : t.readonly ? "仅查看" : "会修改数据";
    const cn = TOOL_CN[n] || n;
    return `<span class="tchip ${cls}" title="${esc(cn)} · ${esc(kind)}（${esc(n)}）">${esc(cn)}</span>`;
  }).join("");
}

/* ---------------- 计划卡片 ---------------- */

const toolMeta = (name) => state.tools[name] || { readonly: false, requiresConfirm: false, describe: name };

const INTENT_CN = {
  archive: "整理归档",
  schedule: "排期",
  report: "报告",
  manage: "作业管理",
  ask: "问答",
  unknown: "需要澄清",
};

function renderPlan(plan) {
  state.plan = plan;
  $("#plan-card").classList.remove("hidden");
  $("#plan-intent").textContent = INTENT_CN[plan.intent] || plan.intent || "";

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
      meta.readonly ? `<span class="tag">仅查看</span>` : `<span class="tag wait">会修改数据</span>`,
      meta.requiresConfirm ? `<span class="tag wait">需要你确认</span>` : "",
    ].join(" ");
    return `
    <li>
      <span class="step-no">${i + 1}</span>
      <div class="step-body">
        <div class="step-top"><span class="stool" title="${esc(s.tool)}">${esc(toolCn(s.tool))}</span>${flags}</div>
        <div class="sreason">${esc(s.reason || "")}</div>
        <div class="sargscn">${esc(stepArgsCn(s.tool, s.args))}</div>
        <details class="srawbox"><summary>查看原始参数</summary><code class="sargs">${esc(s.tool)} ${esc(JSON.stringify(s.args ?? {}))}</code></details>
      </div>
    </li>`;
  }).join("");

  $("#btn-execute").disabled = !!(plan.clarify && plan.clarify.length);
  $("#run-card").classList.add("hidden");

  const usageEl = $("#plan-usage");
  if (usageEl) {
    const usageText = fmtUsage(plan.usage);
    usageEl.textContent = usageText
      ? `${usageText}${plan.attempts > 1 ? `（模型共调用 ${plan.attempts} 次）` : ""}`
      : "";
    usageEl.classList.toggle("hidden", !usageText);
  }
}

function clearPlan() {
  state.plan = null;
  state.runId = null;
  state.awaiting = null;
  $("#plan-card").classList.add("hidden");
  $("#run-card").classList.add("hidden");
}

/* ---------------- 执行结果 ---------------- */

// 把一次工具执行结果翻成中文摘要；不再把带 slotId/opId 的原始 JSON 直接露给用户
const TASK_STATUS_CN = { TODO: "待办", DOING: "进行中", DONE: "已完成" };
function stepResultCn(tool, result) {
  if (!result || typeof result !== "object") return "";
  const n = (x) => (Array.isArray(x) ? x.length : 0);
  switch (tool) {
    case "list_courses":
      return `列出 ${n(result.items)} 门课程`;
    case "search_materials":
      return `找到 ${result.count ?? n(result.items)} 份资料`;
    case "read_material_text":
      return `已读取《${result.title || "资料"}》正文 ${String(result.text || "").length} 字`;
    case "extract_todos":
      return `提取到 ${result.count ?? n(result.todos)} 条待办`;
    case "list_tasks":
      return `列出 ${result.count ?? n(result.items)} 条作业`;
    case "create_task":
      return "已新建作业";
    case "delete_task":
      return "已删除作业";
    case "set_task_status":
      return `作业状态已改为「${TASK_STATUS_CN[result.status] || result.status || "完成"}」`;
    case "update_task":
      return "作业已修改";
    case "move_material":
      return "资料已移动到目标位置";
    case "rename_material":
      return `资料已改名为《${result.title || "资料"}》`;
    case "delete_material":
      return "资料已删除";
    case "add_course":
      return `已新增课程「${result.name || ""}」`;
    case "rename_course":
      return `课程已改名为「${result.name || ""}」`;
    case "delete_course":
      return "课程已删除";
    case "update_schedule_slot":
      return "日程已修改";
    case "delete_schedule_slot":
      return "日程已取消";
    case "list_reports":
      return `列出 ${result.count ?? n(result.items)} 份报告`;
    case "delete_report":
      return "报告已删除";
    case "list_schedule_slots":
      return `列出 ${result.count ?? n(result.items)} 条日程`;
    case "generate_report":
      return `${result.summary || "周报/复习清单"}已生成`;
    case "create_schedule_slot": {
      const s = state.slots.find((x) => x.id === result.slotId);
      if (s && s.startAt && s.endAt) {
        const a = new Date(s.startAt);
        const b = new Date(s.endAt);
        return `已安排 ${fmt(s.startAt)}–${pad2(b.getHours())}:${pad2(b.getMinutes())}`;
      }
      return "已安排日程";
    }
    default:
      return "执行成功";
  }
}

/** 把一步的参数翻成用户能看懂的中文 */
function stepArgsCn(tool, a) {
  a = a || {};
  const idName = (id, list, fallback) => {
    if (!id) return fallback;
    if (String(id).startsWith("$step")) return `第 ${Number(id.slice(5)) + 1} 步查到的结果`;
    const hit = list.find((x) => x.id === id);
    return hit ? hit.title : id;
  };
  const taskName = (id) => idName(id, state.tasks, "该作业");
  const matName = (id) => idName(id, state.materials, "该资料");
  const slotName = (id) => {
    if (!id) return "该日程";
    if (String(id).startsWith("$step")) return `第 ${Number(id.slice(5)) + 1} 步查到的结果`;
    const s = state.slots.find((x) => x.id === id);
    return s ? s.title || fmt(s.startAt) : id;
  };

  switch (tool) {
    case "list_courses":
      return "列出全部课程";
    case "search_materials": {
      const parts = [];
      if (a.q) parts.push(`关键词「${a.q}」`);
      if (a.courseId) parts.push(`课程「${courseName(a.courseId)}」`);
      if (a.tag) parts.push(`标签「${a.tag}」`);
      if (a.ext) parts.push(`格式 ${a.ext}`);
      return parts.length ? "按" + parts.join("、") + "搜索资料" : "搜索全部资料";
    }
    case "read_material_text":
      return `读取《${matName(a.materialId)}》的正文`;
    case "extract_todos":
      return `从 ${Array.isArray(a.materialIds) ? a.materialIds.length : 0} 份资料里提取待办`;
    case "list_tasks": {
      const parts = [];
      if (a.q) parts.push(`关键词「${a.q}」`);
      if (a.courseId) parts.push(`课程「${courseName(a.courseId)}」`);
      if (a.status) parts.push(`状态「${TASK_STATUS_CN[a.status] || a.status}」`);
      return parts.length ? "按" + parts.join("、") + "列出作业" : "列出全部作业";
    }
    case "create_task": {
      const parts = [`标题「${a.title ?? "未命名"}」`];
      if (a.courseId) parts.push(`课程「${courseName(a.courseId)}」`);
      if (a.dueAt) parts.push(`截止 ${fmt(a.dueAt)}`);
      if (a.priority) parts.push(`优先级 ${pText(a.priority)}`);
      return "新建作业：" + parts.join("，");
    }
    case "delete_task":
      return `删除作业「${taskName(a.taskId)}」`;
    case "set_task_status":
      return `把作业「${taskName(a.taskId)}」改为「${TASK_STATUS_CN[a.status] || a.status}」`;
    case "update_task": {
      const parts = [];
      if (a.dueAt) parts.push(`截止时间改为 ${fmt(a.dueAt)}`);
      if (a.title) parts.push(`标题改为「${a.title}」`);
      if (a.priority) parts.push(`优先级改为 ${pText(a.priority)}`);
      return `修改作业「${taskName(a.taskId)}」：${parts.join("，") || "（未指定修改内容）"}`;
    }
    case "move_material": {
      const to = a.courseId
        ? `课程「${courseName(a.courseId)}」`
        : a.folderId
          ? `文件夹「${a.folderId}」`
          : "目标位置";
      return `把《${matName(a.materialId)}》移到${to}`;
    }
    case "rename_material":
      return `把《${matName(a.materialId)}》改名为「${a.title}」`;
    case "delete_material":
      return `删除《${matName(a.materialId)}》`;
    case "add_course":
      return `新增课程「${a.name}」`;
    case "rename_course":
      return `把课程「${courseName(a.courseId)}」改名为「${a.name}」`;
    case "delete_course":
      return `删除课程「${courseName(a.courseId)}」`;
    case "list_schedule_slots":
      return a.from || a.to
        ? `查看 ${a.from ? fmt(a.from) : "…"} – ${a.to ? fmt(a.to) : "…"} 的日程`
        : "查看全部日程";
    case "create_schedule_slot":
      return `给作业「${taskName(a.taskId)}」安排日程：${fmt(a.startAt)} – ${fmt(a.endAt)}`;
    case "update_schedule_slot": {
      const parts = [];
      if (a.startAt) parts.push(`开始改为 ${fmt(a.startAt)}`);
      if (a.endAt) parts.push(`结束改为 ${fmt(a.endAt)}`);
      if (a.title) parts.push(`标题改为「${a.title}」`);
      return `修改日程「${slotName(a.slotId)}」：${parts.join("，") || "（未指定修改内容）"}`;
    }
    case "delete_schedule_slot":
      return `取消日程「${slotName(a.slotId)}」`;
    case "list_reports":
      return "查看历史报告";
    case "delete_report":
      return "删除一份报告";
    case "generate_report":
      return `生成${a.kind === "review" ? "复习清单" : "周报"}${
        a.from && a.to ? `（${fmt(a.from)} – ${fmt(a.to)}）` : ""
      }`;
    default:
      return Object.keys(a).length ? "" : "（无需参数）";
  }
}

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
      <span class="step-no">${s.idx}</span>
      <div class="step-body">
        <div class="step-top">
          <span class="stool" title="${esc(s.tool)}">${esc(toolCn(s.tool))}</span>
          <span class="st st-${s.status}">${esc(t)}</span>
          ${opTag}
        </div>
        ${s.result ? `<div class="sres">${esc(stepResultCn(s.tool, s.result))}</div>` : ""}
        ${s.error ? `<div class="serr">${esc(s.error)}</div>` : ""}
      </div>
    </li>`;
  }).join("");

  const box = $("#await-box");
  if (result.awaiting) {
    box.classList.remove("hidden");
    const ay = result.awaiting;
    const detail = stepArgsCn(ay.tool, ay.args);
    $("#await-desc").textContent =
      `第 ${ay.idx} 步 · ${detail || toolCn(ay.tool)}${ay.reason ? ` · ${ay.reason}` : ""}`;
  } else {
    box.classList.add("hidden");
  }

  const undoBtn = $("#btn-undo");
  const executed = result.steps.some((s) => s.status === "DONE" || s.status === "FAILED");
  undoBtn.classList.toggle("hidden", !executed || result.status === "REVERTED");

  $("#run-summary").textContent =
    `完成 ${result.done} 步` +
    (result.failed ? `，失败 ${result.failed} 步` : "") +
    (result.error ? `｜${result.error}` : "");
}

/* ---------------- 数据加载 ---------------- */

async function loadAll() {
  const [courses, tasks, toolList, ops, materials, slots, reports, runs] = await Promise.all([
    api("/api/courses"),
    api("/api/tasks"),
    api("/api/tools"),
    api("/api/operations"),
    api("/api/materials"),
    api("/api/slots"),
    api("/api/reports"),
    api("/api/runs"),
  ]);
  state.courses = courses;
  state.tasks = tasks;
  state.tools = Object.fromEntries(toolList.map((t) => [t.name, t]));
  state.ops = ops;
  state.materials = materials;
  state.slots = slots;
  state.reports = reports;
  state.runs = runs;

  $("#new-course").innerHTML = state.courses
    .map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");

  renderNavCounts();
  renderKpi();
  renderOverview();
  renderCourseFilters();
  renderTasks();
  renderMaterials();
  renderSlots();
  renderReports();
  renderOps();
  renderToolStrip();
  renderHeroNext();
  await renderResume();

  const dot = $("#conn");
  dot.className = "dot ok";
  dot.title = "后端正常";
}

/* ---------------- 事件 ---------------- */

$$(".nav-item").forEach((b) => { b.onclick = () => switchView(b.dataset.view); });
$$("[data-goto]").forEach((b) => { b.onclick = () => switchView(b.dataset.goto); });

$("#btn-refresh").onclick = async () => {
  try { await loadAll(); toast("已刷新"); } catch (e) { toast(e.message, true); }
};

$$("#task-chips .chip").forEach((chip) => {
  chip.onclick = () => {
    $$("#task-chips .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.filter = chip.dataset.filter;
    renderTasks();
  };
});

$$("[data-slotview]").forEach((chip) => {
  chip.onclick = () => {
    $$("[data-slotview]").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.slotView = chip.dataset.slotview;
    renderSlots();
  };
});

$("#week-prev").onclick = () => {
  state.weekOffset = (state.weekOffset || 0) - 1;
  renderSlots();
};
$("#week-next").onclick = () => {
  state.weekOffset = (state.weekOffset || 0) + 1;
  renderSlots();
};

$("#btn-ask-mat").onclick = askAboutMaterial;
$("#ask-q").onkeydown = (e) => { if (e.key === "Enter") askAboutMaterial(); };
$("#btn-ask-close").onclick = () => $("#ask-answer").classList.add("hidden");
$("#btn-report-close").onclick = () => $("#report-detail").classList.add("hidden");

$("#dtab-content").onclick = () => setDetailTab("content");
$("#dtab-chunks").onclick = () => setDetailTab("chunks");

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

$("#btn-scan").onclick = async () => {
  const root = $("#scan-root").value.trim();
  if (!root) return toast("先填要扫描的目录路径", true);
  const btn = $("#btn-scan");
  btn.disabled = true;
  btn.textContent = "扫描中…";
  try {
    const data = await api("/api/scan", {
      method: "POST",
      body: JSON.stringify({ root, courseId: state.activeCourse || undefined }),
    });
    toast(`扫描完成：成功 ${data.ok} 份、失败 ${data.failed} 份、共 ${data.chunks} 段`);
    if (data.failures.length) {
      console.warn("扫描失败清单", data.failures);
      const names = data.failures.slice(0, 3).map((f) => f.name).join("、");
      toast(`有 ${data.failed} 份解析失败：${names}${data.failed > 3 ? " 等" : ""}（详见控制台）`, true);
    }
    await loadAll();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "扫描导入";
  }
};

$("#btn-mat-close").onclick = () => {
  $("#material-detail").classList.add("hidden");
  state.currentMaterialId = null;
  renderMaterials();
};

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

/* ---------------- 总览 hero：下一步 / 抽一个 / 续上次 / 随机 tips ---------------- */

const HERO_TIPS = [
  "💡 在「资料」页扫描一个文件夹，本地 PDF / Word / PPT 就都进课栈啦",
  "📚 资料问答会给出原文引用，不怕 AI 瞎编 (๑•̀ㅂ•́)و✧",
  "🛡 删除、移动、排日程之前，我都会先问你一句，放心",
  "↩️ 左侧「操作历史」里每一步都能单独撤销，手滑也不怕",
  "🎲 选择困难？点「今天干哪个？」，让骰子替你决定",
  "⏳ 有没做完的计划时，右上角会冒个小胶囊，鼠标放上去能继续",
  "📄 周报里的作业清单是实时从你的待办里算出来的，不掺水",
  "🗂 资料页的「＋ 新增课程」随时能加一门新课",
  "🔍 搜资料记不住全名没关系，打几个关键词就行",
  "📝 说一句「把某某标为完成」，作业状态就改了",
  "⏰ 让 AI 排时间之前，先点「下一步做什么」看看推荐",
  "🌱 每天只做三件最重要的作业，比通宵赶完十件更稳 (｡•̀ᴗ-)✧",
  "🐸 先吃掉那只最丑的青蛙——把最不想做的作业排在第一个时段",
  "🧠 复习间隔越大越不容易忘：今天、明天、周末各来一遍",
  "📵 专注 25 分钟，手机反扣。真的有用 ✧(≖ ◡ ≖✿)",
  "☕ 卡住的时候起来倒杯水，回来可能就想通了 (・∀・)",
  "🌙 熬夜写出来的报告，第二天你可能会看不懂自己写了什么 (つд⊂)",
  "📖 作业截止前 24 小时开始做，焦虑少一半",
  "🎯 目标定「今天看完 3 个小节」比「今天学完一章」靠谱",
  "🧹 每周日花 10 分钟整理资料夹，下周感谢自己",
  "📊 做完的作业记得标「已完成」，周报更好看 (๑•̀ㅂ•́)و✧",
  "🕰 给计划留点空白，才不容易一乱就崩",
  "🍅 番茄钟：25 分钟专注 + 5 分钟休息，四个一组",
  "📎 扫描目录按课程分文件夹，资料会自动归到对应课程",
  "💬 不知道先做哪条？问自己：哪条截止最早？",
  "🎓 实验报告先列提纲再动笔，能省一半时间",
  "😴 睡够 7 小时，比多熬一晚记住的东西多得多",
  "📚 课本别从第一页看，先看目录和结尾小结 (￣▽￣)ノ",
  "🧩 把大作业拆成 3 个 20 分钟的小任务，就没那么吓人了",
  "🔥 白天：还早还早。晚上：DDL 战士上线！(╯°□°)╯︵ ┻━┻",
  "🌈 今天也辛苦了，喝口水、伸个懒腰吧 ヽ(•̀ω•́ )ゝ",
  "📌 待办太多的时候，删掉几条也是一种整理",
  "🗒 日程排太满 = 没排，留 20% 的余量",
  "🎧 学之前先想好「学完要能说出什么」，效率会高很多",
  "🍀 好事会发生在努力的人身上，今天也要加油 (๑˃̵ᴗ˂̵)",
  "🪄 想不起知识点时，先试着讲给自己听",
  "📦 资料多了以后，用课程筛选会清爽很多",
  "⏱ 两分钟能做完的事，现在就做",
  "🧭 先定「这周最重要的三件事」，再排每一天",
  "🖊 手写一遍比看三遍记得牢（真的）",
  "🌤 早起第一小时别刷手机，一天都会顺 (๑•́ ₃ •̀๑)",
  "📅 给作业设上截止时间，AI 才能帮你排",
  "🥤 忘喝水的时候，身体比脑子先罢工",
  "🎨 换个地方学习，比如图书馆窗边，记忆会更牢",
  "🧪 实验报告：目的、步骤、现象、结论，四段就够了",
  "💡 不会的题，先写「我卡在哪一步」",
  "📖 读 PPT 不如读课本，读课本不如自己画一遍结构图",
  "🛌 「再睡五分钟」——人类历史上最大的谎言 (￣▽￣)",
  "🚶 每 45 分钟起来走动 2 分钟",
  "🗓 周五晚上别排任务，留给自己",
  "📝 想到什么记下来，大脑是用来思考不是用来存储的",
  "🪜 每周末回看这周做了什么，写三行就行",
  "🎯 做到 80 分就能交付了，完美主义会拖死你",
  "🎁 给完成的任务打个勾，大脑会奖励你一点多巴胺 ✨",
  "🔔 把通知关掉，世界安静一半",
  "🧘 深呼吸三次再开始写作业，真的能沉下心",
  "🕹 把学习任务当游戏关卡，一次只打一关",
  "🌙 睡前想好明天第一件事，早上会轻松很多",
  "🍵 别空腹学习，低血糖会让你看不进书",
  "🪴 桌面清一点，注意力多一点",
  "📚 同一门课的作业连着做，切换成本更低",
  "🗂 老师：这题不难。你：打开作业后沉默了三分钟 (・_・;)",
  "📝 写报告先写结论，再补过程",
  "🧠 记忆小技巧：把知识点编成一个小故事",
  "⏳ 计划赶不上变化？改计划不丢人，放弃才丢人",
  "📖 读题读两遍，圈出「要求」和「限制」",
  "🎯 今天只定一个必须完成的目标",
  "🫖 泡杯茶，慢慢来，来得及 (´｡• ᵕ •｡`)",
  "📦 资料起个清楚的名字，以后搜起来快很多",
  "🖇 三分钟以内能做完的，立刻做",
  "📚 考试范围：整本书。老师：都在课上讲过 (゜-゜)",
  "🛋 允许自己休息，休息也是计划的一部分",
  "🎓 考前从「最没把握」的地方开始复习",
  "📝 错题本别抄题，只抄错因",
  "🌊 焦虑的时候，先把最显眼的那件事做完",
  "🪄 把「我做不到」换成「我还没试过这个方法」",
  "👀 眼睛累了看看 20 米外的东西 20 秒",
  "🔢 骰子决定不了的，说明你心里其实有答案",
  "🌙 睡前 10 分钟不刷手机，睡眠质量好很多",
  "📖 看不懂的段落，读出声试试",
  "🎯 学习的重点不是记住知识，是能用出来",
  "📅 距离 DDL 还有 1 天 = 24 小时 = 1440 分钟 = 别慌",
  "🪶 周五清空这周欠的账，周末更轻松",
  "🌤 好天气也是去图书馆的理由 (๑•̀ㅂ•́)و",
  "📝 笔记写得漂亮不如写得自己看得懂",
  "💀 「我明天一定开始写」——明天的你也是这么想的",
  "🎲 选择困难？点个骰子，然后接受它的答案",
  "🕰 计划里的休息时间，请像上课一样认真对待",
  "🍁 不同学科的作业分开排，脑子不用来回切",
  "📎 扫描完的资料，记得点开看看正文对不对",
  "🎓 答辩前记得把演示流程走一遍 (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧",
  "😱 明天要交的作业，今天还没动？没关系，先深呼吸",
  "🪄 干净桌面 = 干净脑子",
  "🌙 明天做的事，写到明天的清单里",
  "🎯 把「我想学」换成「今天学 20 分钟」",
  "📚 课本边角的注释，有时比正文更有用",
  "🎓 课代表：作业截止周五。你：周五是哪天来着",
  "🪶 慢慢来，比较快",
  "✨ 今天也是认真生活的一天",
  "⏳ DDL 是第一生产力，但我们还是早点开始吧 (￣▽￣)",
];

function pickHeroTip() {
  const el = $("#hero-sub");
  if (!el) return;
  let t = HERO_TIPS[Math.floor(Math.random() * HERO_TIPS.length)];
  if (HERO_TIPS.length > 1 && el.textContent === t) {
    t = HERO_TIPS[(HERO_TIPS.indexOf(t) + 1) % HERO_TIPS.length];
  }
  el.textContent = t;
}

function sendPrompt(text) {
  $("#ask-input").value = text;
  $("#btn-plan").click();
}

function heroNextTask() {
  const open = state.tasks.filter((t) => t.status !== "DONE");
  if (!open.length) return null;
  const withDue = open.filter((t) => t.dueAt);
  const pool = (withDue.length ? withDue : open).slice();
  pool.sort((a, b) => new Date(a.dueAt || "9999-12-31").getTime() - new Date(b.dueAt || "9999-12-31").getTime());
  return pool[0];
}

function renderHeroNext() {
  const sub = $("#hero-next-sub");
  if (!sub) return;
  const t = heroNextTask();
  state._nextTask = t;
  if (!t) {
    sub.textContent = "没有待办作业，去加一条吧";
  } else {
    sub.textContent = `先做「${t.title}」${t.dueAt ? " · " + dueLabel(t.dueAt) : ""}`;
  }
}

function openPickCard() {
  const card = $("#pick-card");
  if (!card) return;
  const open = state.tasks.filter((t) => t.status !== "DONE");
  if (!open.length) {
    toast("没有待办作业，先去加一条吧 🎲");
    return;
  }
  const t = open[Math.floor(Math.random() * open.length)];
  card.innerHTML = `
    <button class="pick-close" data-pick="close" title="关闭">✕</button>
    <div class="pick-head">🎲 命运选中了</div>
    <div class="pick-title">${esc(t.title)}</div>
    <div class="pick-meta">${esc(courseName(t.courseId))}${t.dueAt ? " · " + esc(dueLabel(t.dueAt)) : " · 未设置截止"}</div>
    <div class="pick-actions">
      <button class="btn primary small" data-pick="start">现在开始</button>
      <button class="btn small" data-pick="tonight">排到今晚</button>
      <button class="btn ghost small" data-pick="again">再抽一次</button>
    </div>`;
  card.classList.remove("hidden");
  card.querySelectorAll("[data-pick]").forEach((b) => {
    b.onclick = () => {
      const act = b.dataset.pick;
      if (act === "again") { openPickCard(); return; }
      card.classList.add("hidden");
      if (act === "close") return;
      if (act === "start") sendPrompt(`把「${t.title}」标为进行中`);
      else sendPrompt(`把「${t.title}」排到今晚 19:00-21:00`);
    };
  });
}

async function renderResume() {
  const wrap = $("#resume-wrap");
  if (!wrap) return;
  const run = (state.runs || []).find((r) => r.status === "AWAITING_CONFIRM");
  if (!run) {
    wrap.classList.remove("show");
    state._resume = null;
    return;
  }
  let detail;
  try {
    detail = await api(`/api/runs/${run.id}`);
  } catch {
    wrap.classList.remove("show");
    return;
  }
  const awaiting = detail.steps.find((s) => s.status === "AWAITING_CONFIRM");
  state._resume = { runId: run.id };
  $("#resume-pill").textContent = awaiting ? "⏳ 有 1 个计划在等你确认" : "⏳ 有 1 个计划没执行";
  $("#resume-text").textContent =
    `「${run.input}」\n` +
    (awaiting
      ? `停在第 ${awaiting.idx} 步 · ${toolCn(awaiting.tool)} · 等待你确认`
      : "计划已生成，还没点执行");
  wrap.classList.add("show");
}

(function initResumeHover() {
  const wrap = $("#resume-wrap"), card = $("#resume-card");
  if (!wrap || !card) return;
  wrap.addEventListener("mouseenter", () => {
    card.classList.add("open");
    const r = wrap.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    let left = Math.min(Math.max(8, r.right - cr.width), window.innerWidth - cr.width - 8);
    let top = r.bottom + 6;
    if (top + cr.height > window.innerHeight - 8) top = Math.max(8, r.top - cr.height - 6);
    card.style.left = left + "px";
    card.style.top = top + "px";
  });
  wrap.addEventListener("mouseleave", () => card.classList.remove("open"));
})();

$("#hero-report").onclick = () => {
  sendPrompt("生成一份本周的学习周报");
};
$("#hero-next").onclick = () => {
  const t = state._nextTask;
  if (t) {
    sendPrompt(`把「${t.title}」排进这周的日程`);
    return;
  }
  switchView("tasks");
};
$("#hero-rand").onclick = openPickCard;
$("#hero-sub").onclick = pickHeroTip;
$("#btn-resume-go").onclick = async () => {
  const r = state._resume;
  if (!r) return;
  try {
    const detail = await api(`/api/runs/${r.runId}`);
    const awaiting = detail.steps.find((s) => s.status === "AWAITING_CONFIRM");
    if (!awaiting && ["DONE", "ABORTED", "REVERTED", "PARTIAL"].includes(detail.status)) {
      toast("这个计划已经结束了");
      await loadAll();
      return;
    }
    if (awaiting) {
      renderRun({
        runId: detail.id,
        status: detail.status,
        done: detail.steps.filter((s) => s.status === "DONE").length,
        failed: detail.steps.filter((s) => s.status === "FAILED").length,
        error: null,
        awaiting: {
          stepId: awaiting.id,
          idx: awaiting.idx,
          tool: awaiting.tool,
          args: awaiting.args,
          reason: awaiting.reason || "",
        },
        steps: detail.steps,
      });
      toast("已定位到等你确认的那一步");
      const card = $("#run-card");
      if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } else {
      const res = await api(`/api/runs/${r.runId}/execute`, { method: "POST" });
      renderRun(res);
      toast("继续执行上次的计划");
    }
  } catch (e) {
    toast(e.message, true);
  }
};
$("#btn-resume-drop").onclick = async () => {
  const r = state._resume;
  if (!r) return;
  try {
    await api(`/api/runs/${r.runId}/abort`, { method: "POST" });
    toast("已放弃上次的计划");
    $("#resume-wrap").classList.remove("show");
    await loadAll();
  } catch (e) {
    toast(e.message, true);
  }
};

/* ---------------- 启动 ---------------- */
(function initHeroTip() { pickHeroTip(); })();

$$(".pchip").forEach((b) => {
  b.onclick = () => {
    $("#ask-input").value = b.dataset.prompt || "";
    $("#btn-plan").click();
  };
});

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
    hint.textContent = plan.clarify && plan.clarify.length ? "需要补充信息" : `共 ${plan.steps.length} 步`;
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
    await loadAll();
    renderRun(result);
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
    await loadAll();
    renderRun(result);
    toast("已确认，继续执行");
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

$("#btn-undo").onclick = () => {
  if (!state.runId) return;
  const btn = $("#btn-undo");
  askUndoConfirm(async () => {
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
  });
};

$("#btn-discard").onclick = () => { clearPlan(); toast("已放弃计划"); };

$("#btn-tool-toggle").onclick = () => {
  const strip = $("#tool-strip");
  const hidden = strip.classList.toggle("hidden");
  $("#btn-tool-toggle").textContent = hidden ? "展开" : "收起";
};

/* ---------------- 启动 ---------------- */

window.addEventListener("hashchange", () => {
  const v = location.hash.slice(1);
  if (viewTitles[v]) switchView(v, true);
});

(async function boot() {
  try {
    await loadAll();
    const initial = location.hash.slice(1);
    switchView(viewTitles[initial] ? initial : "overview", true);
  } catch (e) {
    const dot = $("#conn");
    dot.className = "dot bad";
    dot.title = "后端未连接";
    toast(e.message || "连不上后端，请确认服务已启动", true);
  }
})();
