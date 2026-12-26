(function () {
  if (window.__dshLongStatusWidget) return;
  window.__dshLongStatusWidget = true;

  var STATE_URL = window.__DSH_LONGSTATUS_STATE_URL || "/dsh-longstatus/state";
  var SETTINGS_URL = window.__DSH_LONGSTATUS_SETTINGS_URL || "/dsh-longstatus/settings";
  var ROOT_ID = "dsh-longstatus-root";
  var STYLE_ID = "dsh-longstatus-style";
  var MODAL_ID = "dsh-longstatus-modal";

  var CSS = [
    "#" + ROOT_ID + ", #" + MODAL_ID + " { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; color: #111827; }",
    "#" + ROOT_ID + " *, #" + MODAL_ID + " * { box-sizing: border-box; }",
    "#" + ROOT_ID + ", #" + ROOT_ID + " *, #" + MODAL_ID + ", #" + MODAL_ID + " * { -webkit-app-region: no-drag; }",
    "#" + ROOT_ID + " { position: fixed; right: 22px; bottom: 96px; z-index: 2147483000; }",
    ".dsh-ls-pill { display: flex; align-items: center; gap: 8px; padding: 9px 13px; border-radius: 999px; border: 1px solid #111827; background: #ffffff; color: #111827; font: inherit; font-size: 12px; font-weight: 600; box-shadow: 0 8px 28px rgba(17,24,39,.16); cursor: grab; user-select: none; -webkit-user-select: none; touch-action: none; }",
    ".dsh-ls-dot { width: 8px; height: 8px; border-radius: 50%; background: #9ca3af; display: inline-block; flex: 0 0 auto; }",
    ".dsh-ls-card { display: none; position: absolute; right: 0; bottom: 56px; width: 366px; background: #ffffff; border: 1px solid #d1d5db; border-radius: 14px; box-shadow: 0 18px 50px rgba(17,24,39,.18); overflow: hidden; }",
    ".dsh-ls-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #e5e7eb; }",
    ".dsh-ls-title { font-size: 12px; font-weight: 700; color: #111827; }",
    ".dsh-ls-actions { display: flex; gap: 6px; align-items: center; }",
    ".dsh-ls-btn { border: 1px solid #d1d5db; background: #ffffff; color: #111827; border-radius: 7px; padding: 3px 8px; font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap; }",
    ".dsh-ls-btn:hover { border-color: #111827; }",
    ".dsh-ls-btn-icon { width: 23px; height: 23px; padding: 0; font-size: 14px; line-height: 1; }",
    ".dsh-ls-card-body { padding: 12px; display: flex; flex-direction: column; gap: 8px; }",
    ".dsh-ls-project { font-size: 11px; line-height: 1.4; color: #6b7280; overflow-wrap: anywhere; }",
    ".dsh-ls-count-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }",
    ".dsh-ls-count { font-size: 26px; font-weight: 750; letter-spacing: -.5px; font-variant-numeric: tabular-nums; }",
    ".dsh-ls-count-label { font-size: 11px; color: #6b7280; }",
    ".dsh-ls-current { font-size: 12px; line-height: 1.45; color: #111827; min-height: 18px; overflow-wrap: anywhere; }",
    ".dsh-ls-action { font-size: 11.5px; line-height: 1.45; color: #6b7280; min-height: 16px; overflow-wrap: anywhere; }",
    ".dsh-ls-hint { display: none; font-size: 11px; line-height: 1.45; padding: 6px 8px; border-radius: 7px; color: #92400e; background: #fffbeb; border: 1px solid #fde68a; overflow-wrap: anywhere; }",
    ".dsh-ls-note { display: none; white-space: pre-line; font-size: 11.5px; line-height: 1.5; padding: 6px 8px; border-radius: 7px; border: 1px solid #e5e7eb; background: #f8fafc; color: #374151; overflow-wrap: anywhere; }",
    ".dsh-ls-note.tone-error { color: #991b1b; background: #fef2f2; border-color: #fecaca; }",
    ".dsh-ls-note.tone-ok { color: #166534; background: #f0fdf4; border-color: #bbf7d0; }",
    ".dsh-ls-legend { font-size: 10.5px; line-height: 1.45; color: #6b7280; overflow-wrap: anywhere; }",
    ".dsh-ls-alert-line { display: none; font-size: 11.5px; line-height: 1.45; padding: 6px 8px; border-radius: 7px; color: #92400e; background: #fffbeb; border: 1px solid #fde68a; overflow-wrap: anywhere; }",
    ".dsh-ls-alert-line.tone-error { color: #991b1b; background: #fef2f2; border-color: #fecaca; }",
    ".dsh-ls-alert-line.tone-ok { color: #166534; background: #f0fdf4; border-color: #bbf7d0; }",
    ".dsh-ls-bar { height: 8px; border-radius: 999px; background: #e5e7eb; overflow: hidden; position: relative; }",
    ".dsh-ls-bar > i { display: block; height: 100%; width: 0; background: #111827; border-radius: inherit; transition: width .2s linear; }",
    ".dsh-ls-stagebar { display: none; height: 4px; border-radius: 999px; background: #fef3c7; overflow: hidden; }",
    ".dsh-ls-stagebar > i { display: block; height: 100%; width: 0; background: #d97706; border-radius: inherit; transition: width .2s linear; }",
    ".dsh-ls-meta { font-size: 11px; line-height: 1.45; color: #6b7280; overflow-wrap: anywhere; }",
    ".dsh-ls-force-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 1px; padding-top: 7px; border-top: 1px solid #f1f5f9; font-size: 11px; color: #374151; }",
    ".dsh-ls-force-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    ".dsh-ls-toggle-on { background: #111827 !important; color: #ffffff !important; border-color: #111827 !important; }",
    ".dsh-ls-mini { display: flex; flex-direction: column; gap: 5px; }",
    ".dsh-ls-mini-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 7px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 7px; font-size: 11px; }",
    ".dsh-ls-mini-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    ".dsh-ls-mini-time { flex: 0 0 auto; font-size: 10px; color: #6b7280; white-space: nowrap; }",
    ".dsh-ls-badge { flex: 0 0 auto; font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 999px; border: 1px solid transparent; white-space: nowrap; }",
    ".dsh-ls-badge.tone-info { color: #1f2937; background: #f3f4f6; border-color: #d1d5db; }",
    ".dsh-ls-badge.tone-warn { color: #92400e; background: #fffbeb; border-color: #fde68a; }",
    ".dsh-ls-badge.tone-error { color: #991b1b; background: #fef2f2; border-color: #fecaca; }",
    ".dsh-ls-badge.tone-ok { color: #166534; background: #f0fdf4; border-color: #bbf7d0; }",
    ".dsh-ls-badge.tone-muted { color: #6b7280; background: #f9fafb; border-color: #e5e7eb; }",
    "#" + MODAL_ID + " { display: none; position: fixed; inset: 0; z-index: 2147483001; background: rgba(17,24,39,.38); align-items: center; justify-content: center; padding: 20px; }",
    ".dsh-ls-modal-panel { width: min(980px, 94vw); height: min(850px, 90vh); background: #ffffff; border: 1px solid #d1d5db; border-radius: 16px; box-shadow: 0 24px 80px rgba(17,24,39,.28); display: flex; flex-direction: column; overflow: hidden; }",
    ".dsh-ls-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 16px; border-bottom: 1px solid #e5e7eb; }",
    ".dsh-ls-modal-title { font-size: 15px; font-weight: 750; color: #111827; }",
    ".dsh-ls-modal-sub { font-size: 11px; color: #6b7280; margin-top: 2px; }",
    ".dsh-ls-modal-body { padding: 14px 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 13px; }",
    ".dsh-ls-section-title { font-size: 12px; font-weight: 700; color: #111827; margin: 0 0 2px; }",
    ".dsh-ls-empty { font-size: 12px; color: #6b7280; padding: 8px 0; }",
    ".dsh-ls-session { border: 1px solid #e5e7eb; border-radius: 11px; padding: 10px 11px; display: flex; flex-direction: column; gap: 7px; }",
    ".dsh-ls-session-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }",
    ".dsh-ls-session-name { font-size: 12.5px; font-weight: 650; color: #111827; overflow-wrap: anywhere; }",
    ".dsh-ls-session-project { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; color: #6b7280; overflow-wrap: anywhere; margin-top: 2px; }",
    ".dsh-ls-goal { font-size: 11px; line-height: 1.45; color: #374151; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 7px; padding: 5px 7px; overflow-wrap: anywhere; }",
    ".dsh-ls-todos { display: flex; flex-direction: column; gap: 4px; }",
    ".dsh-ls-todo { display: flex; align-items: flex-start; gap: 7px; font-size: 11.5px; line-height: 1.45; color: #111827; }",
    ".dsh-ls-todo-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }",
    ".dsh-ls-todo-time { flex: 0 0 auto; padding-top: 1px; font-size: 10.5px; color: #6b7280; white-space: nowrap; }",
    ".dsh-ls-job { border: 1px solid #e5e7eb; border-radius: 11px; padding: 10px 11px; display: flex; flex-direction: column; gap: 7px; }",
    ".dsh-ls-job-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }",
    ".dsh-ls-job-name { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; font-weight: 650; overflow-wrap: anywhere; }",
    ".dsh-ls-job-meta { display: flex; gap: 12px; flex-wrap: wrap; font-size: 11px; color: #6b7280; }",
    ".dsh-ls-job-meta b { color: #374151; font-weight: 550; }",
    ".dsh-ls-dest { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; color: #6b7280; overflow-wrap: anywhere; }",
    ".dsh-ls-alert { margin-top: 2px; font-size: 11.5px; line-height: 1.45; padding: 6px 8px; border-radius: 7px; color: #92400e; background: #fffbeb; border: 1px solid #fde68a; overflow-wrap: anywhere; }",
    ".dsh-ls-alert.tone-error { color: #991b1b; background: #fef2f2; border-color: #fecaca; }",
    ".dsh-ls-events { display: flex; flex-direction: column; gap: 5px; }",
    ".dsh-ls-event { display: grid; grid-template-columns: 64px 78px 1fr; gap: 8px; align-items: start; font-size: 11px; line-height: 1.45; padding: 4px 0; border-bottom: 1px solid #f3f4f6; }",
    ".dsh-ls-event-time { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #6b7280; }",
    ".dsh-ls-event-type { font-weight: 650; color: #374151; overflow-wrap: anywhere; }",
    ".dsh-ls-event-text { color: #374151; overflow-wrap: anywhere; }",
    ".dsh-ls-event.tone-error .dsh-ls-event-type { color: #b91c1c; }",
    ".dsh-ls-event.tone-warn .dsh-ls-event-type { color: #b45309; }",
    ".dsh-ls-event.tone-ok .dsh-ls-event-type { color: #15803d; }",
    ".dsh-ls-toasts { position: fixed; right: 22px; bottom: 166px; z-index: 2147483002; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 44px)); pointer-events: none; }",
    ".dsh-ls-toast { pointer-events: auto; background: #ffffff; border: 1px solid #111827; border-left: 4px solid #d97706; border-radius: 10px; box-shadow: 0 14px 36px rgba(17,24,39,.22); padding: 10px 12px; display: flex; align-items: flex-start; gap: 10px; font-size: 12px; line-height: 1.5; color: #111827; }",
    ".dsh-ls-toast.tone-error { border-left-color: #dc2626; }",
    ".dsh-ls-toast.tone-ok { border-left-color: #16a34a; }",
    ".dsh-ls-toast-text { flex: 1; overflow-wrap: anywhere; }",
    ".dsh-ls-toast-close { border: 0; background: transparent; color: #6b7280; cursor: pointer; font: inherit; font-size: 14px; line-height: 1; padding: 0; }",
  ].join("\n");

  function mk(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fmtMB(bytes) {
    var n = Number(bytes || 0);
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + " MB";
    if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
    return n + " B";
  }

  function fmtDuration(ms) {
    if (ms === null || ms === undefined) return "—";
    var s = Math.max(0, Number(ms) / 1000);
    if (s < 60) return s.toFixed(1) + "s";
    var m = Math.floor(s / 60);
    return m + "m " + Math.round(s % 60) + "s";
  }

  function fmtTimer(ms) {
    if (ms === null || ms === undefined) return "—";
    var total = Math.max(0, Math.floor(Number(ms) / 1000));
    if (total < 60) return total + "s";
    var minutes = Math.floor(total / 60);
    var seconds = total % 60;
    if (minutes < 60) return minutes + ":" + String(seconds).padStart(2, "0");
    var hours = Math.floor(minutes / 60);
    return hours + ":" + String(minutes % 60).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
  }

  function fmtEta(seconds) {
    if (seconds === null || seconds === undefined) return "—";
    return fmtDuration(Number(seconds) * 1000);
  }

  function fmtEstimate(seconds) {
    if (seconds === null || seconds === undefined) return "";
    var n = Math.max(1, Math.round(Number(seconds)));
    if (n < 60) return n + "s";
    return fmtEta(n);
  }

  function etaLabel(plan) {
    if (!plan) return "";
    if (plan.etaSeconds === null || plan.etaSeconds === undefined) return "预计剩余 —";
    var prefix = plan.etaReestimated
      ? "已重估剩余 "
      : (plan.etaIsCoarse ? "粗估剩余 " : "预计剩余 ");
    var count = Number(plan.etaEstimateCount) >= 1 ? plan.etaEstimateCount : 1;
    return prefix + fmtEta(plan.etaSeconds) + "（第 " + count + " 次粗估）";
  }

  function itemTimeText(item) {
    if (!item) return "";
    if (item.status === "completed") {
      return item.durationMs !== null && item.durationMs !== undefined ? "用时 " + fmtDuration(item.durationMs) : "";
    }
    if (item.status === "in_progress") {
      if (item.elapsedMs === null || item.elapsedMs === undefined) return "";
      if (item.estimateSeconds === null || item.estimateSeconds === undefined) {
        return "已用 " + fmtDuration(item.elapsedMs);
      }
      var countSuffix = item.reestimated && Number(item.estimateCount) > 1
        ? "（第 " + item.estimateCount + " 次粗估）"
        : "";
      return "已用 " + fmtDuration(item.elapsedMs) +
        (item.reestimated ? " · 重估总 " : " · 估 ") + fmtEstimate(item.estimateSeconds) + countSuffix;
    }
    if (item.status === "pending") {
      return item.estimateSeconds !== null && item.estimateSeconds !== undefined ? "约 " + fmtEstimate(item.estimateSeconds) : "";
    }
    return "";
  }

  function miniTimeText(item) {
    if (!item) return "";
    if (item.status === "completed") {
      return item.durationMs !== null && item.durationMs !== undefined ? "用时 " + fmtDuration(item.durationMs) : "";
    }
    if (item.status === "in_progress") {
      return item.elapsedMs !== null && item.elapsedMs !== undefined ? "已用 " + fmtTimer(item.elapsedMs) : "";
    }
    if (item.status === "pending") {
      return item.estimateSeconds !== null && item.estimateSeconds !== undefined ? "~" + fmtEstimate(item.estimateSeconds) : "";
    }
    return "";
  }

  function briefNote(brief) {
    if (!brief) return null;
    var lines = [];
    if (brief.problem) lines.push(brief.problem.text);
    if (brief.resolved) lines.push(brief.resolved.text);
    if (brief.next) lines.push(brief.next);
    if (!lines.length) return null;
    return { text: lines.join("\n"), tone: brief.resolved ? "ok" : "error" };
  }

  function fmtChars(n) {
    var value = Math.max(0, Number(n) || 0);
    if (value >= 1000) return (value / 1000).toFixed(1) + "k";
    return String(Math.round(value));
  }

  function stageText(stage) {
    if (!stage) return "";
    var text;
    if (stage.type === "tool") {
      text = "正在执行：" + (stage.action || "工具") + " · 已用 " + fmtDuration(stage.elapsedMs);
    } else {
      text = (stage.label || "模型处理中") + " · 已用 " + fmtDuration(stage.elapsedMs);
      if (stage.chunkCount > 0) {
        text += " · 已收到 " + fmtChars(stage.chars) + " 字（" + stage.chunkCount + " 段）";
      } else {
        text += " · 等待输出";
      }
    }
    if (stage.typicalMs !== null && stage.typicalMs !== undefined) {
      var count = Number(stage.estimateCount) >= 1 ? stage.estimateCount : 1;
      if (stage.reestimated) {
        text += " · 第 " + count + " 次粗估，还需 " + fmtEta(stage.etaSeconds) +
          (stage.estimatedTotalMs !== null && stage.estimatedTotalMs !== undefined
            ? "（总约 " + fmtDuration(stage.estimatedTotalMs) + "）"
            : "");
      } else {
        text += " · 阶段粗估还需 " + fmtEta(stage.etaSeconds) +
          "（" + (stage.coarse ? "粗估，" : "") + "第 " + count + " 次）";
      }
    }
    return text;
  }

  function pct(progress) {
    if (progress === null || progress === undefined) return "—";
    return Math.round(Number(progress) * 100) + "%";
  }

  function timeOf(ms) {
    try {
      var d = new Date(ms);
      var p = function (n) { return String(n).padStart(2, "0"); };
      return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    } catch (_) {
      return "";
    }
  }

  function todoBadge(status) {
    if (status === "completed") return { label: "已完成", tone: "ok" };
    if (status === "in_progress") return { label: "进行中", tone: "info" };
    if (status === "error") return { label: "失败", tone: "error" };
    return { label: "等待中", tone: "muted" };
  }

  function eventTone(type) {
    if (type === "tool/error" || type === "error") return "error";
    if (type === "tool/stall" || type === "tool/retry") return "warn";
    if (type === "tool/recovered" || type === "todo" || type === "tool/done" || type === "turn/end") return "ok";
    return "info";
  }

  function boot() {
    if (!document.body || document.getElementById(ROOT_ID)) return;
    if (!document.getElementById(STYLE_ID)) {
      var style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    var root = mk("div");
    root.id = ROOT_ID;

    // ----- floating pill -----
    var pill = mk("button", "dsh-ls-pill");
    pill.type = "button";
    pill.title = "打开 LongStatus 任务监视";
    var pillDot = mk("span", "dsh-ls-dot");
    var pillText = mk("span", null, "任务监视");
    pill.appendChild(pillDot);
    pill.appendChild(pillText);

    // ----- compact card -----
    var card = mk("div", "dsh-ls-card");
    var head = mk("div", "dsh-ls-head");
    head.style.position = "sticky";
    head.style.top = "0";
    head.style.zIndex = "3";
    head.style.background = "#ffffff";
    head.style.cursor = "grab";
    head.style.userSelect = "none";
    head.style.webkitUserSelect = "none";
    head.style.touchAction = "none";
    head.appendChild(mk("span", "dsh-ls-title", "LongStatus 任务监视"));
    var headActions = mk("div", "dsh-ls-actions");
    var fullBtn = mk("button", "dsh-ls-btn", "全部任务");
    fullBtn.type = "button";
    var closeCardBtn = mk("button", "dsh-ls-btn dsh-ls-btn-icon", "×");
    closeCardBtn.type = "button";
    closeCardBtn.title = "收起";
    headActions.appendChild(fullBtn);
    headActions.appendChild(closeCardBtn);
    head.appendChild(headActions);

    var cardBody = mk("div", "dsh-ls-card-body");
    var projectLine = mk("div", "dsh-ls-project", "自动监听所有 DSH 项目");
    var countRow = mk("div", "dsh-ls-count-row");
    var countBig = mk("span", "dsh-ls-count", "—");
    var countLabel = mk("span", "dsh-ls-count-label", "当前状态");
    countRow.appendChild(countBig);
    countRow.appendChild(countLabel);
    var currentLine = mk("div", "dsh-ls-current", "暂无活动中的会话");
    var actionLine = mk("div", "dsh-ls-action", "");
    var stageBar = mk("div", "dsh-ls-stagebar");
    var stageBarFill = mk("i");
    stageBar.appendChild(stageBarFill);
    var longHint = mk("div", "dsh-ls-hint", "");
    var progressNote = mk("div", "dsh-ls-note", "");
    var alertLine = mk("div", "dsh-ls-alert-line", "");
    var cardBar = mk("div", "dsh-ls-bar");
    var cardBarFill = mk("i");
    cardBar.appendChild(cardBarFill);
    var metaLine = mk("div", "dsh-ls-meta", "自动跟踪当前会话的 turn / tool / todo 事件");
    var forceRow = mk("div", "dsh-ls-force-row");
    forceRow.appendChild(mk("span", "dsh-ls-force-label", "强制 todo 计划（未写 todo 时拦截）"));
    var forceBtn = mk("button", "dsh-ls-btn", "关");
    forceBtn.type = "button";
    forceBtn.title = "开启后：没有 todo 计划时拒绝非 todo_write 工具；长任务拆分和进展播报只提示，不会额外拦截工具调用。简单问题可关闭";
    forceRow.appendChild(forceBtn);
    var mini = mk("div", "dsh-ls-mini");

    cardBody.appendChild(projectLine);
    cardBody.appendChild(countRow);
    cardBody.appendChild(currentLine);
    cardBody.appendChild(actionLine);
    cardBody.appendChild(stageBar);
    cardBody.appendChild(longHint);
    cardBody.appendChild(progressNote);
    cardBody.appendChild(alertLine);
    cardBody.appendChild(cardBar);
    var legendLine = mk("div", "dsh-ls-legend", "");
    cardBody.appendChild(legendLine);
    cardBody.appendChild(metaLine);
    cardBody.appendChild(forceRow);
    cardBody.appendChild(mini);
    card.appendChild(head);
    card.appendChild(cardBody);

    root.appendChild(card);
    root.appendChild(pill);
    document.body.appendChild(root);

    var toastWrap = mk("div", "dsh-ls-toasts");
    document.body.appendChild(toastWrap);

    // ----- full modal -----
    var modal = mk("div");
    modal.id = MODAL_ID;
    var panel = mk("div", "dsh-ls-modal-panel");
    var mHead = mk("div", "dsh-ls-modal-head");
    var mTitleWrap = mk("div");
    mTitleWrap.appendChild(mk("div", "dsh-ls-modal-title", "LongStatus 全项目任务监控"));
    mTitleWrap.appendChild(mk("div", "dsh-ls-modal-sub", "自动监听所有 DSH 会话 · 无需调用工具 · 页面刷新不影响监听"));
    var mForce = mk("button", "dsh-ls-btn", "强制 todo：关");
    mForce.type = "button";
    mForce.title = "强制 todo 计划开关（未写 todo 时拦截；拆分/播报仅提示）";
    var mClose = mk("button", "dsh-ls-btn dsh-ls-btn-icon", "×");
    mClose.type = "button";
    mClose.title = "关闭";
    mHead.appendChild(mTitleWrap);
    mHead.appendChild(mForce);
    mHead.appendChild(mClose);
    var mBody = mk("div", "dsh-ls-modal-body");
    panel.appendChild(mHead);
    panel.appendChild(mBody);
    modal.appendChild(panel);
    document.body.appendChild(modal);

    forceBtn.onclick = function () { toggleRequireTodo(); };
    mForce.onclick = function () { toggleRequireTodo(); };

    var lastState = null;
    var modalOpen = false;
    var busy = false;
    var prevOverflow = "";
    var alertsInitialized = false;
    var seenAlertKeys = {};
    var toastSeq = 0;

    function alertKey(alert) {
      return String(alert.id) + ":" + Math.round(Number(alert.t) || 0);
    }

    function removeToast(id) {
      var node = document.getElementById(id);
      if (node && node.parentNode) node.parentNode.removeChild(node);
    }

    function showToast(alert) {
      if (!toastWrap || !alert) return;
      toastSeq += 1;
      var id = "dsh-ls-toast-" + toastSeq;
      var tone = alert.tone === "error" ? " tone-error" : alert.tone === "ok" ? " tone-ok" : "";
      var toast = mk("div", "dsh-ls-toast" + tone);
      toast.id = id;
      toast.appendChild(mk("div", "dsh-ls-toast-text",
        (alert.tone === "ok" ? "✓ " : "⚠ ") +
        (alert.sessionTitle ? "[" + alert.sessionTitle + "] " : "") +
        (alert.text || "")
      ));
      var close = mk("button", "dsh-ls-toast-close", "×");
      close.type = "button";
      close.title = "关闭";
      close.addEventListener("click", function () { removeToast(id); });
      toast.appendChild(close);
      toastWrap.appendChild(toast);
      while (toastWrap.children.length > 3) toastWrap.removeChild(toastWrap.firstChild);
      setTimeout(function () { removeToast(id); }, 9000);
    }

    function openModal() {
      modalOpen = true;
      modal.style.display = "flex";
      prevOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
      if (lastState) renderModal(lastState);
    }

    function closeModal() {
      modalOpen = false;
      modal.style.display = "none";
      document.documentElement.style.overflow = prevOverflow;
    }

    var POS_KEY = "dsh-longstatus-pill-pos-v1";
    var CARD_POS_KEY = "dsh-longstatus-card-pos-v1";
    var TOP_SAFE = 56;
    var dragState = null;
    var cardDragState = null;
    var suppressPillClickUntil = 0;
    var cardAnchor = null;
    var cardManualPos = null;
    function clampRootPos(x, y) {
      var margin = 6;
      var w = pill.offsetWidth || 110;
      var h = pill.offsetHeight || 36;
      var maxX = Math.max(margin, window.innerWidth - w - margin);
      var maxY = Math.max(margin, window.innerHeight - h - margin);
      return { x: Math.max(margin, Math.min(maxX, x)), y: Math.max(margin, Math.min(maxY, y)) };
    }
    function applyRootPos(x, y) {
      var p = clampRootPos(x, y);
      root.style.left = p.x + "px";
      root.style.top = p.y + "px";
      root.style.right = "auto";
      root.style.bottom = "auto";
      return p;
    }
    function saveRootPos(x, y) {
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x: x, y: y })); } catch (_) {}
    }
    function restoreRootPos() {
      try {
        var raw = localStorage.getItem(POS_KEY);
        if (!raw) return;
        var pos = JSON.parse(raw);
        if (pos && typeof pos.x === "number" && typeof pos.y === "number") applyRootPos(pos.x, pos.y);
      } catch (_) {}
    }
    function clampCardPos(x, y, width, height) {
      var margin = 6;
      var minTop = Math.min(TOP_SAFE, Math.max(margin, window.innerHeight - height - margin));
      var maxLeft = Math.max(margin, window.innerWidth - width - margin);
      var maxTop = Math.max(minTop, window.innerHeight - height - margin);
      return {
        x: Math.max(margin, Math.min(maxLeft, x)),
        y: Math.max(minTop, Math.min(maxTop, y)),
      };
    }
    function saveCardPos(x, y) {
      try { localStorage.setItem(CARD_POS_KEY, JSON.stringify({ x: x, y: y })); } catch (_) {}
    }
    function readCardPos() {
      try {
        var raw = localStorage.getItem(CARD_POS_KEY);
        if (!raw) return null;
        var pos = JSON.parse(raw);
        if (pos && typeof pos.x === "number" && typeof pos.y === "number") return pos;
      } catch (_) {}
      return null;
    }
    function clearCardPos() {
      cardManualPos = null;
      try { localStorage.removeItem(CARD_POS_KEY); } catch (_) {}
    }
    function positionCard(anchor) {
      if (!anchor || card.style.display === "none") return;
      var margin = 6;
      var gap = 8;
      card.style.position = "fixed";
      card.style.right = "auto";
      card.style.bottom = "auto";
      card.style.maxWidth = "calc(100vw - 12px)";
      card.style.maxHeight = Math.max(160, window.innerHeight - TOP_SAFE - margin) + "px";
      card.style.overflowY = "auto";
      var rect = card.getBoundingClientRect();
      var width = rect.width || 366;
      var height = rect.height || 300;
      if (cardManualPos) {
        var pinned = clampCardPos(cardManualPos.x, cardManualPos.y, width, height);
        card.style.left = Math.round(pinned.x) + "px";
        card.style.top = Math.round(pinned.y) + "px";
        return;
      }
      var left = anchor.right - width;
      left = Math.max(margin, Math.min(window.innerWidth - width - margin, left));
      var minTop = Math.min(TOP_SAFE, Math.max(margin, window.innerHeight - height - margin));
      var maxTop = Math.max(minTop, window.innerHeight - height - margin);
      var above = anchor.top - gap - minTop;
      var below = window.innerHeight - anchor.bottom - gap - margin;
      var top;
      if (height <= above) top = anchor.top - height - gap;
      else if (height <= below) top = anchor.bottom + gap;
      else top = minTop;
      top = Math.max(minTop, Math.min(maxTop, top));
      card.style.left = Math.round(left) + "px";
      card.style.top = Math.round(top) + "px";
    }
    pill.title = "拖动可移动；点击打开 LongStatus 任务监视";
    pill.addEventListener("pointerdown", function (event) {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      suppressPillClickUntil = 0;
      var rect = root.getBoundingClientRect();
      dragState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        rootX: rect.left,
        rootY: rect.top,
        lastX: rect.left,
        lastY: rect.top,
        moved: false
      };
      try { pill.setPointerCapture(event.pointerId); } catch (_) {}
      pill.style.cursor = "grabbing";
    });
    pill.addEventListener("pointermove", function (event) {
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      var dx = event.clientX - dragState.startX;
      var dy = event.clientY - dragState.startY;
      if (!dragState.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      dragState.moved = true;
      var p = applyRootPos(dragState.rootX + dx, dragState.rootY + dy);
      dragState.lastX = p.x;
      dragState.lastY = p.y;
      event.preventDefault();
    });
    function endPillDrag(event, cancelled) {
      if (!dragState) return;
      if (event && event.pointerId !== undefined && event.pointerId !== dragState.pointerId) return;
      var moved = dragState.moved;
      var lastX = dragState.lastX;
      var lastY = dragState.lastY;
      dragState = null;
      pill.style.cursor = "";
      try { pill.releasePointerCapture(event.pointerId); } catch (_) {}
      if (moved) {
        suppressPillClickUntil = Date.now() + 250;
        saveRootPos(lastX, lastY);
        clearCardPos();
      } else if (!cancelled) {
        suppressPillClickUntil = Date.now() + 250;
        openCard();
      }
    }
    pill.addEventListener("pointerup", function (event) { endPillDrag(event, false); });
    pill.addEventListener("pointercancel", function (event) { endPillDrag(event, true); });
    function openCard() {
      cardAnchor = pill.getBoundingClientRect();
      cardManualPos = readCardPos();
      card.style.display = "block";
      pill.style.display = "none";
      positionCard(cardAnchor);
      poll();
    }
    pill.addEventListener("click", function () {
      if (Date.now() < suppressPillClickUntil) {
        suppressPillClickUntil = 0;
        return;
      }
      openCard();
    });
    function endCardDrag(event) {
      if (!cardDragState) return;
      if (event && event.pointerId !== undefined && event.pointerId !== cardDragState.pointerId) return;
      var moved = cardDragState.moved;
      var lastX = cardDragState.lastX;
      var lastY = cardDragState.lastY;
      cardDragState = null;
      head.style.cursor = "grab";
      try { head.releasePointerCapture(event.pointerId); } catch (_) {}
      if (moved) {
        cardManualPos = { x: lastX, y: lastY };
        saveCardPos(lastX, lastY);
      }
    }
    head.addEventListener("pointerdown", function (event) {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      var target = event.target;
      if (target && target.closest && target.closest("button")) return;
      var rect = card.getBoundingClientRect();
      cardDragState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        cardX: rect.left,
        cardY: rect.top,
        lastX: rect.left,
        lastY: rect.top,
        moved: false
      };
      try { head.setPointerCapture(event.pointerId); } catch (_) {}
      head.style.cursor = "grabbing";
      event.preventDefault();
    });
    head.addEventListener("pointermove", function (event) {
      if (!cardDragState || event.pointerId !== cardDragState.pointerId) return;
      var dx = event.clientX - cardDragState.startX;
      var dy = event.clientY - cardDragState.startY;
      if (!cardDragState.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      cardDragState.moved = true;
      var rect = card.getBoundingClientRect();
      var p = clampCardPos(cardDragState.cardX + dx, cardDragState.cardY + dy, rect.width, rect.height);
      card.style.left = Math.round(p.x) + "px";
      card.style.top = Math.round(p.y) + "px";
      cardManualPos = { x: p.x, y: p.y };
      cardDragState.lastX = p.x;
      cardDragState.lastY = p.y;
      event.preventDefault();
    });
    head.addEventListener("pointerup", endCardDrag);
    head.addEventListener("pointercancel", endCardDrag);
    window.addEventListener("resize", function () {
      if (root.style.left && root.style.top) {
        var rect = root.getBoundingClientRect();
        applyRootPos(rect.left, rect.top);
      }
      if (card.style.display !== "none" && cardAnchor) positionCard(cardAnchor);
    });
    restoreRootPos();
    closeCardBtn.addEventListener("click", function () {
      card.style.display = "none";
      cardAnchor = null;
      pill.style.display = "flex";
    });
    fullBtn.addEventListener("click", openModal);
    mClose.addEventListener("click", closeModal);
    modal.addEventListener("click", function (event) {
      if (event.target === modal) closeModal();
    });
    window.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && modalOpen) closeModal();
    });

    function renderMini(data) {
      mini.textContent = "";
      var current = data.currentSession;
      var sessions = data.sessions || [];
      var rows = 0;
      if (current && current.todo && current.todo.items && current.todo.items.length) {
        var items = current.todo.items.slice().sort(function (a, b) {
          var order = { in_progress: 0, error: 1, pending: 1, completed: 2 };
          var ao = order[a.status] !== undefined ? order[a.status] : 3;
          var bo = order[b.status] !== undefined ? order[b.status] : 3;
          return ao - bo;
        }).slice(0, 3);
        items.forEach(function (item) {
          var row = mk("div", "dsh-ls-mini-row");
          row.appendChild(mk("span", "dsh-ls-mini-name", item.content));
          var extra = miniTimeText(item);
          if (extra) row.appendChild(mk("span", "dsh-ls-mini-time", extra));
          var badge = todoBadge(item.status);
          row.appendChild(mk("span", "dsh-ls-badge tone-" + badge.tone, badge.label));
          mini.appendChild(row);
          rows += 1;
        });
      } else if (sessions.length) {
        sessions.filter(function (s) { return s.status === "running"; }).slice(0, 3).forEach(function (s) {
          var row = mk("div", "dsh-ls-mini-row");
          row.appendChild(mk("span", "dsh-ls-mini-name", s.label || s.title || s.project || s.id));
          row.appendChild(mk("span", "dsh-ls-badge tone-info", "进行中"));
          mini.appendChild(row);
          rows += 1;
        });
      }
      mini.style.display = rows ? "flex" : "none";
    }

    function render(data) {
      lastState = data;
      var settings = data.settings || {};
      var forceOn = settings.requireTodoBeforeTools === true;
      forceBtn.textContent = forceOn ? "开" : "关";
      forceBtn.className = forceOn ? "dsh-ls-btn dsh-ls-toggle-on" : "dsh-ls-btn";
      mForce.textContent = "强制 todo：" + (forceOn ? "开" : "关");
      mForce.className = forceOn ? "dsh-ls-btn dsh-ls-toggle-on" : "dsh-ls-btn";
      var current = data.currentSession || null;
      var sessions = data.sessions || [];
      var alerts = data.alerts || [];
      var activeCount = Number(data.activeSessionCount || 0);
      var todo = current && current.todo ? current.todo : null;
      var plan = todo && todo.total > 0 ? todo : null;

      if (!alertsInitialized) {
        alerts.forEach(function (alert) { seenAlertKeys[alertKey(alert)] = true; });
        alertsInitialized = true;
      } else {
        alerts.forEach(function (alert) {
          var key = alertKey(alert);
          if (seenAlertKeys[key]) return;
          seenAlertKeys[key] = true;
          showToast(alert);
        });
      }

      var recentCutoff = Date.now() - 15000;
      var recentAlerts = alerts.filter(function (alert) { return Number(alert.t || 0) >= recentCutoff; });
      var recentError = recentAlerts.some(function (alert) { return alert.tone === "error"; });
      var recentWarn = recentAlerts.some(function (alert) { return alert.tone === "warn"; });
      pillDot.style.background = recentError
        ? "#dc2626"
        : recentWarn
          ? "#d97706"
          : (activeCount > 0 ? "#16a34a" : (current ? "#6b7280" : "#9ca3af"));
      if (current && plan) {
        pillText.textContent = "任务监视 · " + plan.completed + "/" + plan.total +
          (current.status === "running" && current.turnElapsedMs !== null && current.turnElapsedMs !== undefined
            ? " · " + fmtTimer(current.turnElapsedMs)
            : "");
      } else if (current && current.status === "running") {
        pillText.textContent = "任务监视 · " + fmtTimer(current.turnElapsedMs);
      } else {
        pillText.textContent = "任务监视";
      }

      if (current) {
        var title = current.label || current.title || current.project || current.id;
        projectLine.textContent = (current.project ? current.project + " · " : "") + title;
      } else {
        projectLine.textContent = "自动监听所有 DSH 项目";
      }

      if (current && plan) {
        countBig.textContent = plan.completed + " / " + plan.total;
        countLabel.textContent = "已完成子任务";
      } else if (current) {
        countBig.textContent = "—";
        countLabel.textContent = "暂无 todo 计划";
      } else {
        countBig.textContent = "—";
        countLabel.textContent = "当前状态";
      }

      if (!current) {
        currentLine.textContent = "暂无活动中的会话";
        actionLine.textContent = "";
      } else if (plan && plan.current) {
        currentLine.textContent = "当前子任务：" + plan.current.content +
          (plan.current.elapsedMs !== null && plan.current.elapsedMs !== undefined
            ? " · 已用 " + fmtDuration(plan.current.elapsedMs)
            : "");
        if (current.status === "running") {
          actionLine.textContent = current.currentTool
            ? "正在执行：" + current.currentTool.action + " · 已用 " + fmtDuration(current.currentTool.elapsedMs)
            : "模型处理中…";
        } else {
          actionLine.textContent = "本轮已结束，子任务尚未全部完成";
        }
      } else if (plan && plan.completed >= plan.total) {
        currentLine.textContent = "全部子任务完成";
        actionLine.textContent = current.status === "running" ? "本轮收尾中…" : "";
      } else if (current.status === "running") {
        currentLine.textContent = "当前：" + current.currentAction;
        actionLine.textContent = current.currentTool
          ? "正在执行 · 已用 " + fmtDuration(current.currentTool.elapsedMs)
          : "模型处理中…";
      } else {
        currentLine.textContent = "空闲";
        actionLine.textContent = "";
      }

      var currentStage = current && current.status === "running" ? current.stage : null;
      if (currentStage) {
        actionLine.textContent = stageText(currentStage);
        stageBar.style.display = "block";
        var stagePct = Math.max(0, Math.min(1, Number(currentStage.progress) || 0));
        stageBarFill.style.width = (stagePct * 100).toFixed(1) + "%";
        stageBarFill.style.background = currentStage.over ? "#dc2626" : "#d97706";
      } else {
        stageBar.style.display = "none";
        stageBarFill.style.width = "0%";
      }

      if (current && plan && plan.longRunning) {
        longHint.style.display = "block";
        longHint.textContent =
          "长任务进行中：已运行 " + fmtDuration(plan.current && plan.current.elapsedMs) +
          "，建议在自然检查点用 todo_write 拆成更小的子任务（不增加额外往返）";
      } else {
        longHint.style.display = "none";
        longHint.textContent = "";
      }

      var brief = current && current.status === "running" ? current.brief : null;
      var note = briefNote(brief);
      if (note) {
        progressNote.style.display = "block";
        progressNote.className = "dsh-ls-note tone-" + note.tone;
        progressNote.textContent = note.text;
        alertLine.style.display = "none";
        alertLine.textContent = "";
      } else {
        progressNote.style.display = "none";
        progressNote.textContent = "";
        var latestAlert = alerts.length ? alerts[alerts.length - 1] : null;
        if (latestAlert && Date.now() - Number(latestAlert.t || 0) <= 60000) {
          alertLine.style.display = "block";
          alertLine.className = "dsh-ls-alert-line tone-" + (latestAlert.tone || "warn");
          alertLine.textContent =
            (latestAlert.tone === "ok" ? "✓ " : "⚠ ") +
            (latestAlert.sessionTitle ? "[" + latestAlert.sessionTitle + "] " : "") +
            (latestAlert.text || "");
        } else {
          alertLine.style.display = "none";
          alertLine.textContent = "";
        }
      }

      if (current && plan && plan.completed > 0) {
        cardBar.style.display = "";
        cardBarFill.style.width = ((Number(plan.percent) || 0) * 100).toFixed(1) + "%";
        cardBarFill.style.background = plan.completed >= plan.total ? "#16a34a" : "#111827";
      } else {
        // No measurable todo progress: keep the bar hidden instead of animating
        // a decorative indeterminate bar. The stage bar above still shows real
        // model/tool elapsed activity.
        cardBar.style.display = "none";
        cardBarFill.style.width = "0%";
        cardBarFill.style.background = "#111827";
      }

      if (!current) {
        legendLine.textContent = "";
        metaLine.textContent = "等待 DSH 会话活动… 自动监听所有项目，无需调用任何工具。";
      } else {
        var legendParts = [];
        if (currentStage) {
          var stageCount = Number(currentStage.estimateCount) >= 1 ? currentStage.estimateCount : 1;
          var stageLegend = "细条：当前阶段时间（黄=正常，红=已重估；第 " + stageCount + " 次粗估）";
          if (currentStage.etaSeconds !== null && currentStage.etaSeconds !== undefined) {
            stageLegend += "，还需 " + fmtEta(currentStage.etaSeconds);
          }
          legendParts.push(stageLegend);
        }
        if (plan) {
          legendParts.push("粗条：todo 总进度 " + plan.completed + "/" + plan.total + "，" + etaLabel(plan));
        } else {
          legendParts.push("暂无 todo 计划，不绘制总进度条");
        }
        legendLine.textContent = legendParts.join(" · ");
        var parts = [];
        if (current.status === "running" && current.turnElapsedMs !== null && current.turnElapsedMs !== undefined) {
          parts.push("本轮用时 " + fmtDuration(current.turnElapsedMs));
        }
        if (plan) {
          parts.push(etaLabel(plan));
        } else {
          parts.push("暂无 todo 计划（等待 agent 用 todo_write 制定）");
        }
        if (activeCount > 1) parts.push("活动会话 " + activeCount);
        metaLine.textContent = parts.join(" · ") + " · 点「全部任务」看详情";
      }
      renderMini(data);
      if (modalOpen) renderModal(data);
    }

    function todoRows(items) {
      var wrap = mk("div", "dsh-ls-todos");
      items.slice(0, 16).forEach(function (item) {
        var row = mk("div", "dsh-ls-todo");
        var badge = todoBadge(item.status);
        row.appendChild(mk("span", "dsh-ls-badge tone-" + badge.tone, badge.label));
        row.appendChild(mk("span", "dsh-ls-todo-text", item.content));
        var itemTime = itemTimeText(item);
        if (itemTime) row.appendChild(mk("span", "dsh-ls-todo-time", itemTime));
        wrap.appendChild(row);
      });
      return wrap;
    }

    function sessionCard(session, isCurrent) {
      var wrap = mk("div", "dsh-ls-session");
      if (isCurrent) wrap.style.borderColor = "#111827";
      var head = mk("div", "dsh-ls-session-head");
      var left = mk("div");
      left.appendChild(mk("div", "dsh-ls-session-name", session.label || session.title || session.project || session.id));
      if (session.cwd) left.appendChild(mk("div", "dsh-ls-session-project", session.cwd));
      head.appendChild(left);
      head.appendChild(mk("span", "dsh-ls-badge tone-" + (session.status === "running" ? "info" : "muted"), session.statusLabel || (session.status === "running" ? "进行中" : "空闲")));
      wrap.appendChild(head);

      if (session.goal) wrap.appendChild(mk("div", "dsh-ls-goal", "目标：" + session.goal));

      var todo = session.todo || {};
      var plan = todo.total > 0 ? todo : null;
      var bar = mk("div", "dsh-ls-bar");
      var fill = mk("i");
      if (plan && plan.completed > 0) {
        fill.style.width = ((Number(plan.percent) || 0) * 100).toFixed(1) + "%";
        fill.style.background = plan.completed >= plan.total ? "#16a34a" : "#111827";
      } else {
        // At 0/y there is no visible todo progress to draw; the stage bar
        // carries the real elapsed activity instead of an empty bar.
        bar.style.display = "none";
      }
      bar.appendChild(fill);
      wrap.appendChild(bar);

      var meta = mk("div", "dsh-ls-meta");
      var parts = [];
      if (session.turnElapsedMs !== null && session.turnElapsedMs !== undefined) {
        parts.push((session.status === "running" ? "本轮用时 " : "上轮用时 ") + fmtDuration(session.turnElapsedMs));
      }
      if (plan) {
        parts.push("子任务 " + plan.completed + "/" + plan.total);
        parts.push(etaLabel(plan));
      } else {
        parts.push("暂无 todo 计划");
      }
      if (session.lastEventAt) parts.push("最近活动 " + timeOf(session.lastEventAt));
      meta.textContent = parts.join(" · ");
      wrap.appendChild(meta);

      if (session.status === "running" && session.stage) {
        wrap.appendChild(mk("div", "dsh-ls-action", stageText(session.stage)));
        var stageBar = mk("div", "dsh-ls-stagebar");
        var stageFill = mk("i");
        var stagePct = Math.max(0, Math.min(1, Number(session.stage.progress) || 0));
        stageFill.style.width = (stagePct * 100).toFixed(1) + "%";
        stageFill.style.background = session.stage.over ? "#dc2626" : "#d97706";
        stageBar.appendChild(stageFill);
        stageBar.style.display = "block";
        wrap.appendChild(stageBar);
      } else if (session.status === "running") {
        var action = session.currentTool
          ? "正在执行：" + session.currentTool.action + " · 已用 " + fmtDuration(session.currentTool.elapsedMs)
          : "模型处理中…";
        wrap.appendChild(mk("div", "dsh-ls-action", action));
      } else if (todo.total > 0 && todo.completed < todo.total) {
        wrap.appendChild(mk("div", "dsh-ls-action", "本轮已结束，计划尚未全部完成"));
      }

      var sessionBrief = session.status === "running" ? session.brief : null;
      var sessionNote = briefNote(sessionBrief);
      if (sessionNote) {
        var noteEl = mk("div", "dsh-ls-note tone-" + sessionNote.tone, sessionNote.text);
        noteEl.style.display = "block";
        wrap.appendChild(noteEl);
      }

      if (plan && plan.longRunning) {
        var longHint = mk(
          "div",
          "dsh-ls-hint",
          "长任务进行中：当前子任务已用 " + fmtDuration(plan.current && plan.current.elapsedMs) +
            "，建议在自然检查点拆成更小的子任务（不增加额外往返）。",
        );
        longHint.style.display = "block";
        wrap.appendChild(longHint);
      }

      if (plan) {
        wrap.appendChild(todoRows(plan.items || []));
      } else {
        wrap.appendChild(mk("div", "dsh-ls-meta", "暂无 todo 计划：agent 还没有用 todo_write 写下计划，因此不显示 x/y 或 ETA；当前只显示计时和正在执行的动作。"));
      }
      return wrap;
    }

    function jobRow(job) {
      var wrap = mk("div", "dsh-ls-job");
      var head = mk("div", "dsh-ls-job-head");
      head.appendChild(mk("div", "dsh-ls-job-name", job.filename || job.id));
      head.appendChild(mk("span", "dsh-ls-badge tone-" + job.status.tone, job.status.label));
      wrap.appendChild(head);

      var bar = mk("div", "dsh-ls-bar");
      var fill = mk("i");
      fill.style.width = job.progress === null || job.progress === undefined ? "0%" : (Number(job.progress) * 100).toFixed(1) + "%";
      fill.style.background = job.state === "done" ? "#16a34a" : (job.state === "failed" ? "#dc2626" : "#111827");
      bar.appendChild(fill);
      wrap.appendChild(bar);

      var meta = mk("div", "dsh-ls-job-meta");
      var add = function (label, value) {
        var item = mk("span");
        item.appendChild(document.createTextNode(label + " "));
        item.appendChild(mk("b", null, value));
        meta.appendChild(item);
      };
      add("已接收", fmtMB(job.bytesReceived) + " / " + (job.totalBytes > 0 ? fmtMB(job.totalBytes) : "?"));
      add("速度", job.speedText || "0.00 MB/s");
      add("剩余", job.etaText || "—");
      add("尝试", job.attemptText || "—");
      if (job.resumedFromBytes > 0) add("续传", "从 " + fmtMB(job.resumedFromBytes) + " 继续");
      if (job.proxy) add("代理", job.proxy);
      if (job.headerNames && job.headerNames.length) add("请求头", job.headerNames.length + " 个");
      if (job.sha256Ok === true) add("校验", "SHA-256 通过");
      else if (job.sha256Ok === false) add("校验", "SHA-256 失败");
      wrap.appendChild(meta);
      if (job.url) wrap.appendChild(mk("div", "dsh-ls-dest", "URL: " + job.url));
      if (job.destination) wrap.appendChild(mk("div", "dsh-ls-dest", "保存到: " + job.destination));
      if (job.alert) {
        wrap.appendChild(mk("div", "dsh-ls-alert" + (job.alert.tone === "error" ? " tone-error" : ""), job.alert.text));
      }
      return wrap;
    }

    function renderModal(data) {
      var current = data.currentSession || null;
      var sessions = (data.sessions || []).slice();
      var events = data.events || [];
      var downloads = data.downloads || {};
      var scroll = mBody.scrollTop;
      mBody.textContent = "";

      var totals = data.totals || {};
      var currentPlan = current && current.todo && current.todo.total > 0 ? current.todo : null;
      var summaryParts = [
        "会话 " + Number(totals.sessions || sessions.length),
        "进行中 " + Number(data.activeSessionCount || 0),
      ];
      if (Number(totals.todos || 0) > 0) {
        summaryParts.push("子任务 " + Number(totals.completed || 0) + "/" + Number(totals.todos || 0));
      } else if (currentPlan) {
        summaryParts.push("子任务 " + currentPlan.completed + "/" + currentPlan.total);
      } else {
        summaryParts.push("暂无 todo 计划");
      }
      if (current && current.turnElapsedMs !== null && current.turnElapsedMs !== undefined) {
        summaryParts.push((current.status === "running" ? "本轮用时 " : "上轮用时 ") + fmtDuration(current.turnElapsedMs));
      }
      summaryParts.push("更新于 " + timeOf(data.updatedAt));
      mBody.appendChild(mk("div", "dsh-ls-meta", summaryParts.join(" · ")));

      mBody.appendChild(mk("div", "dsh-ls-section-title", "项目 / 会话（" + sessions.length + "）"));
      if (!sessions.length) {
        mBody.appendChild(mk("div", "dsh-ls-empty", "还没有收到任何会话事件。插件会自动监听每个项目，无需调用工具。"));
      } else {
        sessions.slice(0, 12).forEach(function (session) {
          mBody.appendChild(sessionCard(session, current && session.id === current.id));
        });
      }

      if (downloads.jobs && downloads.jobs.length) {
        var jobs = downloads.jobs.slice().sort(function (a, b) {
          var ar = a.state === "running" || a.state === "pending" ? 0 : 1;
          var br = b.state === "running" || b.state === "pending" ? 0 : 1;
          if (ar !== br) return ar - br;
          return (b.finishedAt || b.createdAt || 0) - (a.finishedAt || a.createdAt || 0);
        });
        mBody.appendChild(mk("div", "dsh-ls-section-title", "下载任务（longstatus_* 工具，可选，共 " + jobs.length + " 个）"));
        jobs.slice(0, 20).forEach(function (job) { mBody.appendChild(jobRow(job)); });
      }

      mBody.appendChild(mk("div", "dsh-ls-section-title", "事件时间线（最近 " + Math.min(events.length, 80) + " / " + events.length + " 条）"));
      if (!events.length) {
        mBody.appendChild(mk("div", "dsh-ls-empty", "暂无事件。开始下一轮任务后会自动出现工具调用、计划更新和错误事件。"));
      } else {
        var wrap = mk("div", "dsh-ls-events");
        events.slice(-80).forEach(function (ev) {
          var tone = ev.tone || eventTone(ev.type);
          var row = mk("div", "dsh-ls-event tone-" + tone);
          row.appendChild(mk("div", "dsh-ls-event-time", timeOf(ev.t)));
          row.appendChild(mk("div", "dsh-ls-event-type", String(ev.type || "")));
          row.appendChild(mk("div", "dsh-ls-event-text",
            (ev.sessionTitle ? "[" + ev.sessionTitle + "] " : "") + (ev.text || "")
          ));
          wrap.appendChild(row);
        });
        mBody.appendChild(wrap);
      }

      mBody.appendChild(mk("div", "dsh-ls-meta", "自动监听所有会话的 turn / step / tool / todo 事件；无需调用任何工具。页面刷新不影响监听；DSH 重启后重新从实时会话收集。"));
      mBody.scrollTop = scroll;
    }

    function setRequireTodo(next) {
      if (busy) return;
      busy = true;
      fetch(SETTINGS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requireTodoBeforeTools: next }),
      })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (settings) {
          if (lastState) {
            lastState.settings = settings;
            render(lastState);
          }
        })
        .catch(function () {})
        .finally(function () { busy = false; });
    }

    function toggleRequireTodo() {
      var current = lastState && lastState.settings && lastState.settings.requireTodoBeforeTools === true;
      setRequireTodo(!current);
    }

    function poll() {
      if (busy) return;
      busy = true;
      fetch(STATE_URL, { cache: "no-store" })
        .then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json();
        })
        .then(function (data) {
          if (data && data.error) throw new Error(String(data.error));
          render(data || { sessions: [], events: [] });
          if (card.style.display !== "none" && cardAnchor) positionCard(cardAnchor);
        })
        .catch(function () {
          pillDot.style.background = "#dc2626";
          if (lastState === null) {
            currentLine.textContent = "未连接插件后端";
            actionLine.textContent = "";
            metaLine.textContent = "请确认 longstatus-monitor 插件已启用（插件页）。";
          }
        })
        .finally(function () { busy = false; });
    }

    poll();
    setInterval(poll, 1000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
