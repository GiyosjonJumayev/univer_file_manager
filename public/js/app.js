/* Kafedra elektron kutubxonasi — interfeys skriptlari (CSP: faqat tashqi fayl) */
(function () {
  "use strict";
  // Interfeys matnlari (rus/ingliz tilida server body[data-i18n] orqali beradi)
  var I18N = {};
  try { I18N = JSON.parse(document.body.getAttribute("data-i18n") || "{}"); } catch (e) { I18N = {}; }
  function T(s, vars) {
    var out = I18N[s] || s;
    if (vars) out = out.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] !== undefined ? vars[k] : m; });
    return out;
  }
  window.T = T;

  // Mobil menyu
  document.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-nav-toggle]");
    if (btn) { document.body.classList.toggle("nav-open"); return; }
    if (document.body.classList.contains("nav-open") && !e.target.closest(".sidebar")) {
      document.body.classList.remove("nav-open");
    }
    var x = e.target.closest(".msg .x");
    if (x) { x.closest(".msg").remove(); }
  });

  // --- Chiroyli tasdiqlash oynasi (window.confirm o'rniga) ---------------------------------
  var dlg = null;
  function confirmBox(message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      if (!window.HTMLDialogElement) { resolve(window.confirm(message)); return; }
      if (!dlg) {
        dlg = document.createElement("dialog");
        dlg.className = "confirm";
        dlg.setAttribute("aria-labelledby", "confirm-title");
        dlg.innerHTML = '<form method="dialog"><div class="confirm-body"><div class="confirm-ic" aria-hidden="true">!</div>' +
          '<div><h3 id="confirm-title"></h3><p></p></div></div><div class="confirm-actions">' +
          '<button class="btn btn-ghost" value="no" type="submit">' + T("Bekor qilish") + '</button>' +
          '<button class="btn btn-primary confirm-ok" value="yes" type="submit"></button></div></form>';
        document.body.appendChild(dlg);
      }
      dlg.classList.toggle("danger", Boolean(opts.danger));
      dlg.querySelector("h3").textContent = opts.title || (opts.danger ? T("Diqqat!") : T("Tasdiqlang"));
      dlg.querySelector("p").textContent = message;
      dlg.querySelector(".confirm-ok").textContent = opts.ok || (opts.danger ? T("Ha, bajarish") : T("Davom etish"));
      dlg.returnValue = "";
      dlg.onclose = function () { resolve(dlg.returnValue === "yes"); };
      dlg.showModal();
      dlg.querySelector(opts.danger ? ".btn-ghost" : ".confirm-ok").focus();
    });
  }
  window.confirmBox = confirmBox;

  function isDanger(f) {
    if (f.hasAttribute("data-danger")) return true;
    var a = f.getAttribute("action") || "";
    var d = f.querySelector("input[name=decision]");
    return /ochirish|parol-tiklash/.test(a) || Boolean(d && d.value === "reject");
  }

  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (f.method === "dialog") return;
    var msg = f.getAttribute("data-confirm");
    if (msg && !f._confirmed) {
      e.preventDefault();
      var submitter = e.submitter;
      confirmBox(msg, { danger: isDanger(f), ok: f.getAttribute("data-confirm-ok") }).then(function (ok) {
        if (!ok) return;
        f._confirmed = true;
        if (f.requestSubmit) f.requestSubmit(submitter && submitter.form === f ? submitter : undefined); else f.submit();
      });
      return;
    }
    f._confirmed = false;
    f._dirty = false;
    var b = e.submitter || f.querySelector("button[type=submit]:not([data-keep])");
    if (b && !f.hasAttribute("data-no-lock") && !b.hasAttribute("data-keep")) {
      setTimeout(function () {
        b.setAttribute("disabled", "disabled"); b.classList.add("is-busy");
        if (b.getAttribute("data-busy-text")) b.textContent = b.getAttribute("data-busy-text");
      }, 10);
    }
  });

  // --- Saqlanmagan o'zgarishlar haqida ogohlantirish (katta tahrirlash formalari) --------------
  var guarded = document.querySelectorAll("form .form-actions, form[data-guard]");
  guarded.forEach(function (el) {
    var f = el.tagName === "FORM" ? el : el.closest("form");
    if (!f || f.method !== "post") return;
    f.addEventListener("input", function () { f._dirty = true; });
    f.addEventListener("change", function () { f._dirty = true; });
  });
  window.addEventListener("beforeunload", function (e) {
    var dirty = Array.prototype.some.call(document.forms, function (f) { return f._dirty; });
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  // --- Muvaffaqiyat xabarlari 6 soniyadan so'ng o'zi yopiladi ----------------------------------
  document.querySelectorAll(".msg.success, .msg.info").forEach(function (m) {
    setTimeout(function () { m.classList.add("hide"); setTimeout(function () { m.remove(); }, 350); }, 6000);
  });

  // --- «/» tugmasi — qidiruvga o'tish ---------------------------------------------------------
  document.addEventListener("keydown", function (e) {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var s = document.querySelector("[data-hotkey-search]");
    if (s && s.offsetParent !== null) { e.preventDefault(); s.focus(); s.select(); }
  });

  // --- Yorug'/tungi rejim ---------------------------------------------------------------------
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-theme-toggle]");
    if (!b) return;
    var root = document.documentElement;
    var cur = root.getAttribute("data-theme") || "auto";
    var dark = cur === "dark" || (cur === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var next = dark ? "light" : "dark";
    root.setAttribute("data-theme", next);
    document.cookie = "theme=" + next + "; path=/; max-age=31536000; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
    b.title = next === "dark" ? T("Mavzu: tungi") : T("Mavzu: yorug‘");
  });

  // Tanlov o'zgarganda formani avtomatik yuborish
  document.querySelectorAll("[data-autosubmit]").forEach(function (el) {
    el.addEventListener("change", function () { el.form.submit(); });
  });

  // Fayl yuklash maydoni
  document.querySelectorAll(".drop").forEach(function (drop) {
    var input = drop.querySelector("input[type=file]");
    var out = drop.querySelector(".chosen");
    if (!input) return;
    ["dragenter", "dragover"].forEach(function (ev) {
      drop.addEventListener(ev, function () { drop.classList.add("over"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      drop.addEventListener(ev, function () { drop.classList.remove("over"); });
    });
    input.addEventListener("change", function () {
      if (!out) return;
      if (input.files && input.files[0]) {
        var f = input.files[0];
        var mb = (f.size / 1048576).toFixed(1);
        out.textContent = f.name + " (" + mb + " MB)";
        var max = parseFloat(drop.getAttribute("data-max-mb") || "0");
        if (max && f.size > max * 1048576) {
          out.textContent += " — " + T("Fayl hajmi {n} MB dan oshmasligi kerak.", { n: max });
          out.style.color = "var(--anor)";
        } else { out.style.color = ""; }
      } else { out.textContent = ""; }
    });
  });

  // Yuklama formasi: jami soatlarni jonli hisoblash
  var hoursGrid = document.querySelector("table.hours-grid");
  if (hoursGrid) {
    var recalc = function () {
      ["r", "h"].forEach(function (side) {
        var sum = 0;
        hoursGrid.querySelectorAll("input[name$='_" + side + "']").forEach(function (i) {
          var v = parseFloat((i.value || "0").replace(",", "."));
          if (!isNaN(v)) sum += v;
        });
        var cell = hoursGrid.querySelector("[data-total='" + side + "']");
        if (cell) cell.textContent = (Math.round(sum * 10) / 10).toString();
      });
    };
    hoursGrid.addEventListener("input", recalc);
    recalc();
    // "h" ni "r" dan nusxalash
    var copyBtn = document.querySelector("[data-copy-plan]");
    if (copyBtn) copyBtn.addEventListener("click", function () {
      hoursGrid.querySelectorAll("input[name$='_r']").forEach(function (r) {
        var h = hoursGrid.querySelector("input[name='" + r.name.replace(/_r$/, "_h") + "']");
        if (h && r.value && parseFloat(r.value) > 0) h.value = r.value;
      });
      recalc();
    });
  }

  // Kalendar reja mavzulari: qatorlar topics[i][maydon] ko'rinishida
  var fs = document.querySelector("[data-topics]");
  if (fs) {
    var list = fs.querySelector("[data-rows]");
    var tpl = document.getElementById("empty-topic");
    var counter = parseInt(fs.getAttribute("data-next") || "0", 10);
    var renumber = function () {
      var n = 0, sum = 0;
      list.querySelectorAll(".trow").forEach(function (row) {
        if (row.classList.contains("removed")) return;
        n += 1;
        var o = row.querySelector("input[name$='[ord]']");
        if (o && (!o.value || row.hasAttribute("data-new"))) o.value = n;
        var h = row.querySelector("input[name$='[plan_hours]']");
        if (h) sum += parseInt(h.value || "0", 10) || 0;
      });
      var t = document.querySelector("[data-topic-total]");
      if (t) t.textContent = sum;
      var c = document.querySelector("[data-topic-count]");
      if (c) c.textContent = n;
    };
    var addRow = function (title, content, hours) {
      var html = tpl.innerHTML.replace(/__i__/g, String(counter++));
      var wrap = document.createElement("div");
      wrap.innerHTML = html.trim();
      var row = wrap.firstElementChild;
      row.setAttribute("data-new", "1");
      list.appendChild(row);
      if (title) row.querySelector("input[name$='[title]']").value = title;
      if (content) row.querySelector("textarea[name$='[content]']").value = content;
      if (hours) row.querySelector("input[name$='[plan_hours]']").value = hours;
      renumber();
      return row;
    };
    document.querySelectorAll("[data-add-topic]").forEach(function (b) {
      b.addEventListener("click", function () {
        var row = addRow();
        var inp = row.querySelector("input[name$='[title]']");
        if (inp) inp.focus();
      });
    });
    list.addEventListener("click", function (e) {
      var rm = e.target.closest("[data-remove]");
      if (!rm) return;
      var row = rm.closest(".trow");
      if (row.hasAttribute("data-new")) { row.remove(); renumber(); return; }
      var del = row.querySelector("input[name$='[del]']");
      if (del) {
        del.value = del.value === "1" ? "" : "1";
        row.classList.toggle("removed", del.value === "1");
        rm.setAttribute("title", del.value === "1" ? T("Qaytarish") : T("Mavzuni o‘chirish"));
      }
      renumber();
    });
    list.addEventListener("input", renumber);

    var bulkBtn = document.querySelector("[data-bulk-apply]");
    if (bulkBtn) bulkBtn.addEventListener("click", function () {
      var ta = document.getElementById("bulk-topics");
      var defH = parseInt((document.getElementById("bulk-hours") || {}).value || "2", 10) || 2;
      var cur = null, added = 0;
      (ta.value || "").split(/\r?\n/).forEach(function (raw) {
        var line = raw.replace(/\s+$/, "");
        if (!line.trim()) return;
        if (/^\s+|^[-–•]\s*/.test(line) && cur) {
          var c = cur.querySelector("textarea[name$='[content]']");
          c.value = (c.value ? c.value + " " : "") + line.replace(/^\s*[-–•]?\s*/, "");
          return;
        }
        var m = line.match(/^(?:\d+[.)]\s*)?(.*?)(?:\s*[|;]\s*(\d+))?$/);
        cur = addRow(m[1].trim(), "", m[2] || defH);
        added += 1;
      });
      if (added) { ta.value = ""; var d = ta.closest("details"); if (d) d.open = false; }
    });
    renumber();
  }
})();

/* Parolni ko'rsatish va parol kuchi ko'rsatkichi */
(function () {
  "use strict";
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-pw-toggle]");
    if (!b) return;
    var i = document.getElementById(b.getAttribute("data-pw-toggle"));
    if (!i) return;
    var show = i.type === "password";
    i.type = show ? "text" : "password";
    i.setAttribute("data-pw", "1");
    b.setAttribute("aria-label", show ? "Parolni yashirish" : "Parolni ko‘rsatish");
  });
  document.querySelectorAll("[data-pw-meter]").forEach(function (i) {
    var m = document.getElementById(i.getAttribute("data-pw-meter"));
    if (!m) return;
    i.addEventListener("input", function () {
      var v = i.value, s = 0;
      if (v.length >= 8) s++;
      if (v.length >= 12) s++;
      if (/[a-z]/i.test(v) && /\d/.test(v)) s++;
      if (/[^a-z0-9]/i.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v))) s++;
      if (v.length < 8) s = Math.min(s, 1);
      m.setAttribute("data-score", s);
      m.firstElementChild.style.width = (v ? Math.max(12, s * 25) : 0) + "%";
    });
  });

  // Kirish ma'lumotlari: parolni ko'rsatish, nusxa olish, chop etish
  document.addEventListener("click", function (e) {
    var r = e.target.closest("[data-reveal]");
    if (r) {
      var el = document.getElementById(r.getAttribute("data-reveal"));
      if (!el) return;
      var shown = el.getAttribute("data-shown") === "1";
      el.textContent = shown ? "••••-••••-••••" : el.getAttribute("data-secret");
      el.setAttribute("data-shown", shown ? "0" : "1");
      r.lastChild.textContent = " " + (shown ? T("Ko‘rsatish") : T("Yashirish"));
      return;
    }
    var c = e.target.closest("[data-copy]");
    if (c) {
      var t = document.getElementById(c.getAttribute("data-copy"));
      if (!t) return;
      var text = t.getAttribute("data-secret") || t.textContent.trim();
      var done = function () { var o = c.lastChild.textContent; c.lastChild.textContent = " " + T("Nusxa olindi"); setTimeout(function () { c.lastChild.textContent = o; }, 1600); };
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done);
      else {
        var ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (err) { /* */ } ta.remove();
      }
      return;
    }
    if (e.target.closest("[data-print]")) window.print();
  });

  // Sillabus/fan dasturi: faylni tanlash bilan darhol yuklash (tasdiqdan so'ng)
  document.querySelectorAll("input[data-autoupload]").forEach(function (inp) {
    inp.addEventListener("change", function () {
      if (!inp.files || !inp.files[0]) return;
      var f = inp.files[0];
      var max = parseFloat(inp.getAttribute("data-max-mb") || "0");
      if (max && f.size > max * 1048576) { window.alert(T("Fayl hajmi {n} MB dan oshmasligi kerak.", { n: max })); inp.value = ""; return; }
      var msg = T("«{name}» fayli {type} sifatida yuklansinmi?\n\nYuklangandan so‘ng uni almashtirib bo‘lmaydi — fayl to‘g‘riligini tekshiring.", { name: f.name, type: inp.getAttribute("data-autoupload") });
      confirmBox(msg, { title: T("Faylni yuklash"), ok: T("Ha, yuklash") }).then(function (ok) {
        if (!ok) { inp.value = ""; return; }
        var lab = inp.closest("label");
        if (lab) { lab.classList.add("busy"); var sp = lab.querySelector("span"); if (sp) sp.textContent = T("Yuklanmoqda…"); }
        inp.form.submit();
      });
    });
  });

  // Telegram'ni ulash: bot orqali tasdiqlanguncha kutib, sahifani yangilaydi
  var tgWait = document.querySelector("[data-tg-wait]");
  if (tgWait && window.fetch) {
    var tries = 0;
    var poll = function () {
      if (++tries > 300 || document.hidden) { if (tries <= 300) setTimeout(poll, 3000); return; }
      fetch("/profil/telegram.json", { credentials: "same-origin", headers: { accept: "application/json" } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (d && d.linked) window.location.reload(); else setTimeout(poll, 3000); })
        .catch(function () { setTimeout(poll, 6000); });
    };
    setTimeout(poll, 3000);
  }

  // Muddat shakli: til tanlovi faqat hujjat turlari uchun ko'rinadi
  var kindSel = document.getElementById("id_kind");
  if (kindSel) {
    var sync = function () {
      document.querySelectorAll("[data-show-kinds]").forEach(function (el) {
        el.hidden = el.getAttribute("data-show-kinds").split(",").indexOf(kindSel.value) < 0;
      });
    };
    kindSel.addEventListener("change", sync);
    sync();
  }
})();
