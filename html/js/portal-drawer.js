/* ==========================================================================
   Homelab Portal · Device Detail Drawer Module (P-05D Phase 1)
   Zero build step · Strict CSP ('self') · Explicit dependency injection
   ========================================================================== */
(function (global) {
  "use strict";

  const root = global.HomelabModules = global.HomelabModules || {};

  root.createDeviceDrawer = function createDeviceDrawer(ctx) {
    function showDrawerShell() {
      document.body.classList.add("drawer-open");
      if (window.innerWidth < 960) document.body.classList.add("drawer-lock");
      document.getElementById("detailDrawer").classList.add("open");
      document.getElementById("detailDrawer").setAttribute("aria-hidden", "false");
      document.getElementById("drawerBackdrop").classList.add("open");
      document.getElementById("drawerCloseBtn").focus();
    }

    function closeDrawer() {
      ctx.setSelectedDeviceId(null);
      document.body.classList.remove("drawer-open");
      if (!document.body.classList.contains("topo-fs-active")) {
        document.body.classList.remove("drawer-lock");
      }
      document.getElementById("detailDrawer").classList.remove("open");
      document.getElementById("detailDrawer").setAttribute("aria-hidden", "true");
      document.getElementById("drawerBackdrop").classList.remove("open");
      ctx.renderDevices();
      if (typeof ctx.onClose === "function") ctx.onClose();
    }

    function openDeviceDrawer(dev, animateOpen = true) {
      ctx.setSelectedDeviceId(dev.id);
      const statusPayload = ctx.getStatusPayload();
      const publicConfig = ctx.getPublicConfig();
      const launch = ctx.resolveDeviceAdminUrl(dev);
      const p = (statusPayload && statusPayload.probes && statusPayload.probes[dev.id]) || {};
      const svc = ctx.getServiceStatus(dev);
      const srvLink = ctx.getServerLinkStatus(dev);
      const cliReach = ctx.getClientReachStatus(dev);
      const readOnly = Boolean(publicConfig && publicConfig.readOnly);

      document.getElementById("drawerTitle").textContent = dev.name;
      const body = document.getElementById("drawerBody");
      body.textContent = "";

      // Hero
      const hero = document.createElement("div");
      hero.className = "drawer-hero";
      hero.appendChild(ctx.buildThumbNode(dev, "drawer-hero-img", 28));
      const hInfo = document.createElement("div");
      hInfo.className = "u-min-w-0";
      const hName = document.createElement("div");
      hName.className = "drawer-hero-name";
      hName.textContent = dev.name;
      const hSub = document.createElement("div");
      hSub.className = "setting-desc";
      hSub.textContent = `${dev.site} · ${ctx.ICON_LABELS[dev.icon] || "网络设备"}${dev.note ? ` · ${dev.note}` : ""}`;
      const openLink = document.createElement("a");
      openLink.className = "btn btn-primary drawer-open-btn";
      openLink.href = launch.url;
      openLink.target = "_blank";
      openLink.rel = "noopener noreferrer";
      openLink.textContent = "打开设备后台";
      openLink.addEventListener("click", () => ctx.recordVisit(dev.name, launch.url));
      hInfo.append(hName, hSub, openLink);
      hero.appendChild(hInfo);
      body.appendChild(hero);

      // Telemetry section
      const sec1 = document.createElement("div");
      sec1.className = "drawer-section";
      const t1 = document.createElement("div");
      t1.className = "drawer-sec-title";
      t1.textContent = "实时状态（双视角）";
      const kv1 = document.createElement("div");
      kv1.className = "kv-table";
      const cliReachWrap = document.createElement("span");
      cliReachWrap.className = "drawer-cli-inline";
      cliReachWrap.appendChild(ctx.makeStatusInline(cliReach.tone, cliReach.label));
      const singleProbeBtn = document.createElement("button");
      singleProbeBtn.type = "button";
      singleProbeBtn.className = "btn btn-ghost btn-xs";
      singleProbeBtn.textContent = "单设备检测";
      singleProbeBtn.title = "仅由本机浏览器检测当前这 1 台设备可达性";
      singleProbeBtn.addEventListener("click", () => {
        const cur = ctx.getDeviceById(dev.id) || dev;
        ctx.probeSingleDeviceFromClient(cur);
      });
      cliReachWrap.appendChild(singleProbeBtn);
      const monMode = ctx.getDeviceMonitorMode(dev);
      kv1.append(
        ctx.makeKvRow("服务可达状态", ctx.makeStatusInline(svc.tone, `${svc.label}${p.httpStatus ? ` (${p.httpStatus})` : ""}`)),
        ctx.makeKvRow("监控策略", ctx.MONITOR_MODE_LABELS[monMode] || "常驻在线"),
        ctx.makeKvRow("设备后台入口", `${ctx.URL_KEY_LABELS[launch.key] || "主地址"}（${launch.reason}）`),
        ctx.makeKvRow("服务端链路", ctx.makeStatusInline(srvLink.tone, srvLink.label)),
        ctx.makeKvRow("当前客户端可达", cliReachWrap),
        ctx.makeKvRow("TCP / HTTP 耗时", ctx.getLatencyText(dev)),
        ctx.makeKvRow("最近检测时间", ctx.getLastProbedClock()),
        ctx.makeKvRow("异常原因", ctx.explainErrorZh(p.error))
      );
      sec1.append(t1, kv1);
      body.appendChild(sec1);

      // Plugin Backends section (distinct from hardware device admin backend)
      const plugins = ctx.getDevicePlugins(dev);
      if (plugins.length > 0 || !readOnly) {
        const secSvc = document.createElement("div");
        secSvc.className = "drawer-section";
        const svcHead = document.createElement("div");
        svcHead.className = "drawer-sec-head";
        const tSvc = document.createElement("div");
        tSvc.className = "drawer-sec-title";
        tSvc.textContent = plugins.length ? `插件后台 (${plugins.length})` : "插件后台";
        svcHead.appendChild(tSvc);
        if (!readOnly) {
          const addPluginBtn = document.createElement("button");
          addPluginBtn.type = "button";
          addPluginBtn.className = "btn btn-ghost btn-xs";
          addPluginBtn.textContent = "+ 添加插件";
          addPluginBtn.addEventListener("click", () => {
            closeDrawer();
            ctx.openDeviceModal(ctx.getDeviceById(dev.id) || dev, { expandPlugins: true, addEmptyRow: true });
          });
          svcHead.appendChild(addPluginBtn);
        }
        secSvc.appendChild(svcHead);

        if (plugins.length > 0) {
          for (const s of plugins) {
            const sResolved = ctx.resolveServiceLaunchUrl(dev, s);
            const row = document.createElement("div");
            row.className = "backup-row";
            const left = document.createElement("div");
            left.className = "u-min-w-0";
            const lbl = document.createElement("div");
            lbl.className = "drawer-row-lbl drawer-plugin-lbl";
            lbl.appendChild(ctx.makePluginIconSvg(12));
            const lblTxt = document.createElement("span");
            lblTxt.textContent = s.name;
            lbl.appendChild(lblTxt);
            const uTxt = document.createElement("div");
            uTxt.className = "setting-desc mono drawer-row-url";
            uTxt.textContent = sResolved.url;
            left.append(lbl, uTxt);

            const actWrap = document.createElement("div");
            actWrap.className = "drawer-row-acts";
            const cpBtn = document.createElement("button");
            cpBtn.type = "button";
            cpBtn.className = "btn btn-ghost";
            cpBtn.textContent = "复制";
            cpBtn.addEventListener("click", () => ctx.copyText(sResolved.url).then((ok) => ctx.showToast(ok ? `已复制 ${sResolved.url}` : "复制失败")));
            const goA = document.createElement("a");
            goA.className = "btn btn-primary";
            goA.href = sResolved.url;
            goA.target = "_blank";
            goA.rel = "noopener noreferrer";
            goA.textContent = "打开";
            goA.addEventListener("click", () => ctx.recordVisit(`${dev.name} · ${s.name}`, sResolved.url));
            actWrap.append(cpBtn, goA);
            row.append(left, actWrap);
            secSvc.appendChild(row);
          }
        } else {
          const hint = document.createElement("div");
          hint.className = "setting-desc drawer-plugin-empty";
          hint.textContent = "暂无插件后台（如 rtp2httpd、OpenClash、Docker 等），点击右上角即可挂载到此设备卡片内。";
          secSvc.appendChild(hint);
        }
        body.appendChild(secSvc);
      }

      // Addresses & SSH section
      const sec2 = document.createElement("div");
      sec2.className = "drawer-section";
      const t2 = document.createElement("div");
      t2.className = "drawer-sec-title";
      t2.textContent = "设备后台地址与 SSH";
      const urls = dev.urls || { lan: dev.url };
      for (const k of ["lan", "tailscale", "magicdns", "custom", "fallback"]) {
        const u = urls[k];
        if (!u || !ctx.isSafeHttpUrl(u)) continue;
        const row = document.createElement("div");
        row.className = "backup-row";
        const left = document.createElement("div");
        left.className = "u-min-w-0";
        const lbl = document.createElement("div");
        lbl.className = "drawer-row-lbl";
        lbl.textContent = k === launch.key ? `${ctx.URL_KEY_LABELS[k]}（当前选用）` : ctx.URL_KEY_LABELS[k];
        const uTxt = document.createElement("div");
        uTxt.className = "setting-desc mono drawer-row-url";
        uTxt.textContent = u;
        left.append(lbl, uTxt);

        const actWrap = document.createElement("div");
        actWrap.className = "drawer-row-acts";
        const cpBtn = document.createElement("button");
        cpBtn.className = "btn btn-ghost";
        cpBtn.textContent = "复制";
        cpBtn.addEventListener("click", () => {
          ctx.copyText(u).then((ok) => ctx.showToast(ok ? "已复制地址" : "复制失败，请长按手动复制"));
        });
        const goA = document.createElement("a");
        goA.className = "btn btn-secondary";
        goA.href = u;
        goA.target = "_blank";
        goA.rel = "noopener noreferrer";
        goA.textContent = "访问";
        actWrap.append(cpBtn, goA);
        row.append(left, actWrap);
        sec2.appendChild(row);
      }

      if (dev.ssh) {
        const sshRow = document.createElement("div");
        sshRow.className = "backup-row";
        const sTxt = document.createElement("span");
        sTxt.className = "mono";
        sTxt.textContent = dev.ssh;
        const sBtn = document.createElement("button");
        sBtn.className = "btn btn-secondary";
        sBtn.textContent = "复制 SSH";
        sBtn.addEventListener("click", () => {
          ctx.copyText(dev.ssh).then((ok) => ctx.showToast(ok ? `已复制 ${dev.ssh}` : "复制失败，请长按手动复制"));
        });
        sshRow.append(sTxt, sBtn);
        sec2.appendChild(sshRow);
      }
      body.appendChild(sec2);

      // Footer buttons
      const foot = document.getElementById("drawerFoot");
      foot.textContent = "";
      if (!readOnly) {
        const pinBtn = document.createElement("button");
        pinBtn.className = "btn btn-secondary";
        pinBtn.textContent = dev.pinned ? "取消置顶" : "置顶";
        pinBtn.addEventListener("click", () => {
          const cur = ctx.getDeviceById(dev.id) || dev;
          cur.pinned = !cur.pinned;
          ctx.refreshActiveViews();
          ctx.enqueueSave();
          ctx.showToast(cur.pinned ? "已置顶" : "已取消置顶");
        });

        const editBtn = document.createElement("button");
        editBtn.className = "btn btn-secondary drawer-edit-btn";
        editBtn.textContent = "编辑设备";
        editBtn.addEventListener("click", () => ctx.openDeviceModal(ctx.getDeviceById(dev.id) || dev));

        const delBtn = document.createElement("button");
        delBtn.className = "btn btn-danger";
        delBtn.textContent = "删除";
        delBtn.addEventListener("click", () => ctx.confirmDeleteDevice(ctx.getDeviceById(dev.id) || dev));
        foot.append(pinBtn, editBtn, delBtn);
      }

      if (animateOpen) showDrawerShell();
      ctx.renderDevices();
    }

    function openGenericNodeDrawer(title, subtitle, rows) {
      ctx.setSelectedDeviceId(null);
      document.getElementById("drawerTitle").textContent = title;
      const body = document.getElementById("drawerBody");
      body.textContent = "";
      const sub = document.createElement("p");
      sub.className = "setting-desc drawer-sub-mb";
      sub.textContent = subtitle;
      const kv = document.createElement("div");
      kv.className = "kv-table";
      for (const [k, v] of rows) kv.appendChild(ctx.makeKvRow(k, v));
      body.append(sub, kv);
      document.getElementById("drawerFoot").textContent = "";
      showDrawerShell();
    }

    function bindControls() {
      const closeBtn = document.getElementById("drawerCloseBtn");
      const backdrop = document.getElementById("drawerBackdrop");
      if (closeBtn) closeBtn.addEventListener("click", closeDrawer);
      if (backdrop) backdrop.addEventListener("click", closeDrawer);
    }

    return {
      openDeviceDrawer,
      openGenericNodeDrawer,
      showDrawerShell,
      closeDrawer,
      bindControls
    };
  };
})(window);
