(function () {
  if (window.__dshLongStatusWidget) return;
  window.__dshLongStatusWidget = true;

  var DEFAULT_STATE_URL = "/dsh-longstatus/state";
  var DEFAULT_LIVE_URL = "http://127.0.0.1:8765/";

  function boot() {
    if (!document.body || document.getElementById("dsh-longstatus-root")) return;

    var root = document.createElement("div");
    root.id = "dsh-longstatus-root";
    root.style.cssText = [
      "position:fixed",
      "right:22px",
      "bottom:96px",
      "z-index:2147483000",
      "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif",
      "color:#111827",
    ].join(";");

    // ---- collapsed pill ----
    var pill = document.createElement("button");
    pill.type = "button";
    pill.title = "打开 LongStatus 任务监视";
    pill.style.cssText = [
      "display:flex",
      "align-items:center",
      "gap:8px",
      "padding:9px 13px",
      "border-radius:999px",
      "border:1px solid #111827",
      "background:#ffffff",
      "color:#111827",
      "font:inherit",
      "font-size:12px",
      "font-weight:600",
      "box-shadow:0 8px 28px rgba(17,24,39,.16)",
      "cursor:pointer",
    ].join(";");
    var pillDot = document.createElement("span");
    pillDot.style.cssText = "width:8px;height:8px;border-radius:50%;background:#9ca3af;display:inline-block;";
    var pillText = document.createElement("span");
    pillText.textContent = "任务监视";
    pill.appendChild(pillDot);
    pill.appendChild(pillText);

    // ---- expanded card ----
    var card = document.createElement("div");
    card.style.cssText = [
      "display:none",
      "width:322px",
      "background:#ffffff",
      "border:1px solid #d1d5db",
      "border-radius:14px",
      "box-shadow:0 18px 50px rgba(17,24,39,.18)",
      "overflow:hidden",
    ].join(";");

    var head = document.createElement("div");
    head.style.cssText = [
      "display:flex",
      "align-items:center",
      "justify-content:space-between",
      "gap:8px",
      "padding:10px 12px",
      "border-bottom:1px solid #e5e7eb",
    ].join(";");
    var headTitle = document.createElement("span");
    headTitle.textContent = "LongStatus 任务监视";
    headTitle.style.cssText = "font-size:12px;font-weight:700;color:#111827;";
    var headActions = document.createElement("span");
    headActions.style.cssText = "display:flex;gap:6px;align-items:center;";
    var openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.textContent = "完整面板";
    openBtn.style.cssText = "border:1px solid #d1d5db;background:#fff;color:#111827;border-radius:7px;padding:3px 8px;font:inherit;font-size:11px;cursor:pointer;";
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "×";
    closeBtn.title = "收起";
    closeBtn.style.cssText = "border:1px solid #d1d5db;background:#fff;color:#111827;border-radius:7px;width:23px;height:23px;padding:0;font-size:14px;line-height:1;cursor:pointer;";
    headActions.appendChild(openBtn);
    headActions.appendChild(closeBtn);
    head.appendChild(headTitle);
    head.appendChild(headActions);

    var body = document.createElement("div");
    body.style.cssText = "padding:12px;display:flex;flex-direction:column;gap:9px;";

    var countRow = document.createElement("div");
    countRow.style.cssText = "display:flex;align-items:baseline;justify-content:space-between;gap:8px;";
    var countText = document.createElement("span");
    countText.textContent = "— / 6";
    countText.style.cssText = "font-size:26px;font-weight:750;letter-spacing:-.5px;font-variant-numeric:tabular-nums;";
    var countLabel = document.createElement("span");
    countLabel.textContent = "已完成子任务";
    countLabel.style.cssText = "font-size:11px;color:#6b7280;";
    countRow.appendChild(countText);
    countRow.appendChild(countLabel);

    var currentLine = document.createElement("div");
    currentLine.textContent = "正在连接实时任务…";
    currentLine.style.cssText = "font-size:12px;line-height:1.45;color:#111827;min-height:18px;overflow-wrap:anywhere;";

    var bar = document.createElement("div");
    bar.style.cssText = "height:8px;border-radius:999px;background:#e5e7eb;overflow:hidden;";
    var barFill = document.createElement("i");
    barFill.style.cssText = "display:block;height:100%;width:0;background:#111827;border-radius:inherit;transition:width .2s linear;";
    bar.appendChild(barFill);

    var metaLine = document.createElement("div");
    metaLine.textContent = "等待连接…";
    metaLine.style.cssText = "font-size:11px;line-height:1.45;color:#6b7280;overflow-wrap:anywhere;";

    body.appendChild(countRow);
    body.appendChild(currentLine);
    body.appendChild(bar);
    body.appendChild(metaLine);
    card.appendChild(head);
    card.appendChild(body);

    root.appendChild(card);
    root.appendChild(pill);
    document.body.appendChild(root);

    var expanded = false;
    function setExpanded(value) {
      expanded = value;
      card.style.display = value ? "block" : "none";
      pill.style.display = value ? "none" : "flex";
    }
    pill.addEventListener("click", function () { setExpanded(true); poll(); });
    closeBtn.addEventListener("click", function () { setExpanded(false); });
    openBtn.addEventListener("click", function () {
      window.open(DEFAULT_LIVE_URL, "_blank", "noopener,noreferrer");
    });

    var stateUrl = window.__DSH_LONGSTATUS_STATE_URL || DEFAULT_STATE_URL;
    var busy = false;

    function setOnline(online) {
      pillDot.style.background = online ? "#16a34a" : "#9ca3af";
    }

    function poll() {
      if (busy) return;
      busy = true;
      fetch(stateUrl, { cache: "no-store" })
        .then(function (response) { return response.json().then(function (data) { return { ok: response.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok || result.data.error) throw new Error((result.data && result.data.error) || "HTTP error");
          var snap = result.data;
          setOnline(true);
          countText.textContent = String(snap.finishedStages) + " / 6";
          var running = (snap.stages || []).filter(function (row) { return row.status && row.status.code === "running"; })[0];
          if (running) {
            currentLine.textContent = "当前：" + running.name + " · " + Math.round((running.progress || 0) * 100) + "%";
            barFill.style.width = ((running.progress || 0) * 100).toFixed(1) + "%";
            barFill.style.background = "#111827";
            metaLine.textContent = "总任务预计剩余 " + Number(snap.etaTotal || 0).toFixed(1) + "s · 异常 " + snap.faultCount + " · 点「完整面板」看详情";
          } else if (snap.done) {
            currentLine.textContent = "全部子任务完成";
            barFill.style.width = "100%";
            barFill.style.background = "#16a34a";
            metaLine.textContent = "用时 " + Number(snap.t || 0).toFixed(1) + "s · 异常 " + snap.faultCount + " · 点「完整面板」看报告";
          } else {
            currentLine.textContent = "等待任务启动…";
            barFill.style.width = "0%";
            metaLine.textContent = "实时任务准备中";
          }
        })
        .catch(function () {
          setOnline(false);
          currentLine.textContent = "未连接实时后端";
          barFill.style.width = "0%";
          metaLine.textContent = "请先运行 py scripts/live_demo.py --port 8765";
        })
        .finally(function () { busy = false; });
    }

    poll();
    setInterval(poll, 1000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
