(function () {
  if (window.__dshLongStatusWidget) return;
  window.__dshLongStatusWidget = true;

  var STATE_URL = window.__DSH_LONGSTATUS_STATE_URL || "/dsh-longstatus/state";
  var ROOT_ID = "dsh-longstatus-root";
  var STYLE_ID = "dsh-longstatus-style";
  var MODAL_ID = "dsh-longstatus-modal";

  var CSS = [
    "#" + ROOT_ID + ", #" + MODAL_ID + " { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; color: #111827; }",
    "#" + ROOT_ID + " *, #" + MODAL_ID + " * { box-sizing: border-box; }",
    "#" + ROOT_ID + " { position: fixed; right: 22px; bottom: 96px; z-index: 2147483000; }",
    ".dsh-ls-pill { display: flex; align-items: center; gap: 8px; padding: 9px 13px; border-radius: 999px; border: 1px solid #111827; background: #ffffff; color: #111827; font: inherit; font-size: 12px; font-weight: 600; box-shadow: 0 8px 28px rgba(17,24,39,.16); cursor: pointer; }",
    ".dsh-ls-dot { width: 8px; height: 8px; border-radius: 50%; background: #9ca3af; display: inline-block; flex: 0 0 auto; }",
    ".dsh-ls-card { display: none; position: absolute; right: 0; bottom: 56px; width: 346px; background: #ffffff; border: 1px solid #d1d5db; border-radius: 14px; box-shadow: 0 18px 50px rgba(17,24,39,.18); overflow: hidden; }",
    ".dsh-ls-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #e5e7eb; }",
    ".dsh-ls-title { font-size: 12px; font-weight: 700; color: #111827; }",
    ".dsh-ls-actions { display: flex; gap: 6px; align-items: center; }",
    ".dsh-ls-btn { border: 1px solid #d1d5db; background: #ffffff; color: #111827; border-radius: 7px; padding: 3px 8px; font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap; }",
    ".dsh-ls-btn:hover { border-color: #111827; }",
    ".dsh-ls-btn-icon { width: 23px; height: 23px; padding: 0; font-size: 14px; line-height: 1; }",
    ".dsh-ls-card-body { padding: 12px; display: flex; flex-direction: column; gap: 9px; }",
    ".dsh-ls-count-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }",
    ".dsh-ls-count { font-size: 26px; font-weight: 750; letter-spacing: -.5px; font-variant-numeric: tabular-nums; }",
    ".dsh-ls-count-label { font-size: 11px; color: #6b7280; }",
    ".dsh-ls-current { font-size: 12px; line-height: 1.45; color: #111827; min-height: 18px; overflow-wrap: anywhere; }",
    ".dsh-ls-bar { height: 8px; border-radius: 999px; background: #e5e7eb; overflow: hidden; }",
    ".dsh-ls-bar > i { display: block; height: 100%; width: 0; background: #111827; border-radius: inherit; transition: width .2s linear; }",
    ".dsh-ls-meta { font-size: 11px; line-height: 1.45; color: #6b7280; overflow-wrap: anywhere; }",
    ".dsh-ls-mini { display: flex; flex-direction: column; gap: 5px; }",
    ".dsh-ls-mini-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 7px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 7px; font-size: 11px; }",
    ".dsh-ls-mini-name { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    ".dsh-ls-badge { flex: 0 0 auto; font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 999px; border: 1px solid transparent; white-space: nowrap; }",
    ".dsh-ls-badge.tone-info { color: #1f2937; background: #f3f4f6; border-color: #d1d5db; }",
    ".dsh-ls-badge.tone-warn { color: #92400e; background: #fffbeb; border-color: #fde68a; }",
    ".dsh-ls-badge.tone-error { color: #991b1b; background: #fef2f2; border-color: #fecaca; }",
    ".dsh-ls-badge.tone-ok { color: #166534; background: #f0fdf4; border-color: #bbf7d0; }",
    ".dsh-ls-badge.tone-muted { color: #6b7280; background: #f9fafb; border-color: #e5e7eb; }",
    "#" + MODAL_ID + " { display: none; position: fixed; inset: 0; z-index: 2147483001; background: rgba(17,24,39,.38); align-items: center; justify-content: center; padding: 20px; }",
    ".dsh-ls-modal-panel { width: min(960px, 94vw); height: min(820px, 88vh); background: #ffffff; border: 1px solid #d1d5db; border-radius: 16px; box-shadow: 0 24px 80px rgba(17,24,39,.28); display: flex; flex-direction: column; overflow: hidden; }",
    ".dsh-ls-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 16px; border-bottom: 1px solid #e5e7eb; }",
    ".dsh-ls-modal-title { font-size: 15px; font-weight: 750; color: #111827; }",
    ".dsh-ls-modal-sub { font-size: 11px; color: #6b7280; margin-top: 2px; }",
    ".dsh-ls-modal-body { padding: 14px 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }",
    ".dsh-ls-section-title { font-size: 12px; font-weight: 700; color: #111827; margin: 0 0 2px; }",
    ".dsh-ls-empty { font-size: 12px; color: #6b7280; padding: 8px 0; }",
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
    ".dsh-ls-event-type { font-weight: 650; color: #374151; }",
    ".dsh-ls-event-text { color: #374151; overflow-wrap: anywhere; }",
    ".dsh-ls-event.tone-error .dsh-ls-event-type { color: #b91c1c; }",
    ".dsh-ls-event.tone-warn .dsh-ls-event-type { color: #b45309; }",
    ".dsh-ls-event.tone-ok .dsh-ls-event-type { color: #15803d; }",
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

  function eventTone(type) {
    if (type === "http_error" || type === "disconnect" || type === "checksum_mismatch" || type === "final_failure") return "error";
    if (type === "stall" || type === "retry") return "warn";
    if (type === "success") return "ok";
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
    pill.title = "打开 LongStatus 下载任务监视";
    var pillDot = mk("span", "dsh-ls-dot");
    var pillText = mk("span", null, "任务监视");
    pill.appendChild(pillDot);
    pill.appendChild(pillText);

    // ----- compact card -----
    var card = mk("div", "dsh-ls-card");
    var head = mk("div", "dsh-ls-head");
    head.appendChild(mk("span", "dsh-ls-title", "LongStatus 下载任务监视"));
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
    var countRow = mk("div", "dsh-ls-count-row");
    var countBig = mk("span", "dsh-ls-count", "0 / 0");
    var countLabel = mk("span", "dsh-ls-count-label", "已完成子任务");
    countRow.appendChild(countBig);
    countRow.appendChild(countLabel);
    var currentLine = mk("div", "dsh-ls-current", "暂无下载任务");
    var cardBar = mk("div", "dsh-ls-bar");
    var cardBarFill = mk("i");
    cardBar.appendChild(cardBarFill);
    var metaLine = mk("div", "dsh-ls-meta", "让 agent 调用 longstatus_start_download 启动下载");
    var mini = mk("div", "dsh-ls-mini");
    cardBody.appendChild(countRow);
    cardBody.appendChild(currentLine);
    cardBody.appendChild(cardBar);
    cardBody.appendChild(metaLine);
    cardBody.appendChild(mini);
    card.appendChild(head);
    card.appendChild(cardBody);

    root.appendChild(card);
    root.appendChild(pill);
    document.body.appendChild(root);

    // ----- full modal -----
    var modal = mk("div");
    modal.id = MODAL_ID;
    var panel = mk("div", "dsh-ls-modal-panel");
    var mHead = mk("div", "dsh-ls-modal-head");
    var mTitleWrap = mk("div");
    mTitleWrap.appendChild(mk("div", "dsh-ls-modal-title", "LongStatus 下载任务监控"));
    mTitleWrap.appendChild(mk("div", "dsh-ls-modal-sub", "真实下载任务 · 自动重试/停滞检测/SHA-256 校验"));
    var mClose = mk("button", "dsh-ls-btn dsh-ls-btn-icon", "×");
    mClose.type = "button";
    mClose.title = "关闭";
    mHead.appendChild(mTitleWrap);
    mHead.appendChild(mClose);
    var mBody = mk("div", "dsh-ls-modal-body");
    panel.appendChild(mHead);
    panel.appendChild(mBody);
    modal.appendChild(panel);
    document.body.appendChild(modal);

    var lastState = null;
    var modalOpen = false;
    var busy = false;
    var prevOverflow = "";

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

    pill.addEventListener("click", function () {
      card.style.display = "block";
      pill.style.display = "none";
      poll();
    });
    closeCardBtn.addEventListener("click", function () {
      card.style.display = "none";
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

    function renderMini(jobs) {
      mini.textContent = "";
      var active = jobs.filter(function (job) { return job.state === "running" || job.state === "pending"; }).slice(0, 3);
      if (!active.length) {
        mini.style.display = "none";
        return;
      }
      mini.style.display = "flex";
      active.forEach(function (job) {
        var row = mk("div", "dsh-ls-mini-row");
        row.appendChild(mk("span", "dsh-ls-mini-name", job.filename));
        var right = mk("span");
        right.style.display = "flex";
        right.style.alignItems = "center";
        right.style.gap = "8px";
        right.appendChild(mk("span", null, pct(job.progress)));
        right.appendChild(mk("span", "dsh-ls-badge tone-" + job.status.tone, job.status.label));
        row.appendChild(right);
        mini.appendChild(row);
      });
    }

    function render(data) {
      lastState = data;
      var summary = data.summary || {};
      var jobs = data.jobs || [];
      var total = Number(summary.total || 0);
      var finished = Number(summary.finished || 0);
      var running = Number(summary.running || 0);
      var faultCount = Number(summary.faultCount || 0);
      var current = null;
      if (summary.currentJobId) {
        current = jobs.filter(function (job) { return job.id === summary.currentJobId; })[0] || null;
      }

      pillDot.style.background = running > 0 ? "#16a34a" : (total > 0 ? "#6b7280" : "#9ca3af");
      pillText.textContent = total > 0 ? "任务监视 · " + finished + "/" + total : "任务监视";

      countBig.textContent = finished + " / " + total;
      if (current) {
        var curSuffix = "";
        if (current.stalled) curSuffix = "（停滞中）";
        else if (current.retrying) curSuffix = "（重试中）";
        currentLine.textContent = "当前：" + current.filename + " · " + pct(current.progress) + curSuffix;
      } else if (total === 0) {
        currentLine.textContent = "暂无下载任务";
      } else if (running > 0) {
        currentLine.textContent = "等待下载状态更新…";
      } else {
        currentLine.textContent = Number(summary.failed || 0) > 0 ? "任务结束（有失败）" : "全部下载任务完成";
      }

      var fill = summary.percent;
      if (fill === null || fill === undefined) {
        fill = current && current.progress !== null && current.progress !== undefined ? current.progress : null;
      }
      cardBarFill.style.width = fill === null || fill === undefined ? "0%" : (Number(fill) * 100).toFixed(1) + "%";
      cardBarFill.style.background = total > 0 && finished >= total && !Number(summary.failed || 0) ? "#16a34a" : "#111827";

      if (total === 0) {
        metaLine.textContent = "让 agent 调用 longstatus_start_download 启动下载，进度会实时显示在这里。";
      } else {
        var parts = ["已接收 " + fmtMB(summary.receivedBytes) + " / " + fmtMB(summary.totalBytes)];
        if (summary.etaSeconds !== null && summary.etaSeconds !== undefined) {
          parts.push("总预计剩余 " + Number(summary.etaSeconds).toFixed(0) + "s");
        }
        parts.push("异常 " + faultCount);
        parts.push("点「全部任务」看详情");
        metaLine.textContent = parts.join(" · ");
      }
      renderMini(jobs);
      if (modalOpen) renderModal(data);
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
      if (job.sha256Ok === true) add("校验", "SHA-256 通过");
      else if (job.sha256Ok === false) add("校验", "SHA-256 失败");
      wrap.appendChild(meta);

      if (job.url) wrap.appendChild(mk("div", "dsh-ls-dest", "URL: " + job.url));
      if (job.destination) wrap.appendChild(mk("div", "dsh-ls-dest", "保存到: " + job.destination));
      if (job.alert) {
        var alert = mk("div", "dsh-ls-alert" + (job.alert.tone === "error" ? " tone-error" : ""), job.alert.text);
        wrap.appendChild(alert);
      }
      return wrap;
    }

    function renderModal(data) {
      var summary = data.summary || {};
      var jobs = (data.jobs || []).slice();
      var events = data.events || [];
      var scroll = mBody.scrollTop;
      mBody.textContent = "";

      mBody.appendChild(mk("div", "dsh-ls-meta",
        "已完成 " + Number(summary.finished || 0) + "/" + Number(summary.total || 0) +
        " · 进行中 " + Number(summary.running || 0) +
        " · 失败 " + Number(summary.failed || 0) +
        " · 异常事件 " + Number(summary.faultCount || 0) +
        (summary.percent !== null && summary.percent !== undefined ? " · 总字节进度 " + (Number(summary.percent) * 100).toFixed(1) + "%" : "") +
        (summary.etaSeconds !== null && summary.etaSeconds !== undefined ? " · 总预计剩余 " + Number(summary.etaSeconds).toFixed(0) + "s" : "")
      ));

      mBody.appendChild(mk("div", "dsh-ls-section-title", "任务（" + jobs.length + "）"));
      if (!jobs.length) {
        mBody.appendChild(mk("div", "dsh-ls-empty", "暂无下载任务。让 agent 调用 longstatus_start_download，或使用本插件的 longstatus_* 工具启动下载。"));
      } else {
        jobs.sort(function (a, b) {
          var ar = a.state === "running" || a.state === "pending" ? 0 : 1;
          var br = b.state === "running" || b.state === "pending" ? 0 : 1;
          if (ar !== br) return ar - br;
          return (b.finishedAt || b.createdAt || 0) - (a.finishedAt || a.createdAt || 0);
        });
        jobs.slice(0, 50).forEach(function (job) { mBody.appendChild(jobRow(job)); });
      }

      mBody.appendChild(mk("div", "dsh-ls-section-title", "事件时间线（最近 " + Math.min(events.length, 80) + " / " + events.length + " 条）"));
      if (!events.length) {
        mBody.appendChild(mk("div", "dsh-ls-empty", "暂无事件。下载错误、重试、停滞、恢复、校验与完成都会记录在这里。"));
      } else {
        var wrap = mk("div", "dsh-ls-events");
        events.slice(-80).forEach(function (ev) {
          var row = mk("div", "dsh-ls-event tone-" + eventTone(ev.type));
          row.appendChild(mk("div", "dsh-ls-event-time", timeOf(ev.t)));
          row.appendChild(mk("div", "dsh-ls-event-type", String(ev.type || "")));
          row.appendChild(mk("div", "dsh-ls-event-text",
            (ev.jobName || "") +
            (ev.attempt != null ? " · 第 " + ev.attempt + " 次" : "") +
            (ev.detail ? " · " + ev.detail : "")
          ));
          wrap.appendChild(row);
        });
        mBody.appendChild(wrap);
      }

      mBody.appendChild(mk("div", "dsh-ls-meta", "数据来自本插件 longstatus_* 工具启动的真实下载任务；页面刷新不影响正在进行的任务。"));
      mBody.scrollTop = scroll;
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
          render(data || { summary: {}, jobs: [], events: [] });
        })
        .catch(function () {
          pillDot.style.background = "#dc2626";
          if (lastState === null) {
            currentLine.textContent = "未连接插件后端";
            metaLine.textContent = "请确认 longstatus-monitor 插件已启用（插件页）。";
          }
          pillText.textContent = "任务监视";
        })
        .finally(function () { busy = false; });
    }

    poll();
    setInterval(poll, 1000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
