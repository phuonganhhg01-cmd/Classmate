(function () {
  "use strict";
  const C = window.CLASSMATE_CONFIG || {}, $app = document.getElementById("app"), enc = encodeURIComponent;
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cfgOk = () => /^https:\/\//.test(C.SUPABASE_URL || "") && !!C.SUPABASE_KEY && !/DÁN/.test(String(C.SUPABASE_URL) + String(C.SUPABASE_KEY));
  const base = String(C.SUPABASE_URL || "").replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  let session = null;
  try { session = JSON.parse(localStorage.getItem("cm_session") || "null"); } catch (e) { session = null; }
  const S = { profile: null, schools: [], classes: [], students: [], cur: localStorage.getItem("cm_cur") || "", tab: "home", edit: null, q: "", arch: false,
    authTab: "in", authType: "teacher", info: "", lastEmail: "", ready: false, rules: [], weeks: [], entries: [], week: "", joins: [],
    me: null, mine: null, mineEntries: [], mineWeeks: [], joinReq: null, jf: { code: "", name: "" } };

  const VI = [["Invalid login credentials", "Email hoặc mật khẩu không đúng"], ["User already registered", "Email này đã được đăng ký"],
    ["Email not confirmed", "Email chưa được xác nhận. Hãy mở thư xác nhận trong hộp thư của bạn"], ["Password should be at least", "Mật khẩu cần ít nhất 6 ký tự"],
    ["rate limit", "Gửi quá nhiều yêu cầu, hãy thử lại sau ít phút"], ["duplicate key", "Dữ liệu này đã tồn tại (trùng)"],
    ["Failed to fetch", "Không kết nối được máy chủ. Kiểm tra mạng và địa chỉ dự án trong config.js"]];
  const vi = m => { m = String(m || ""); for (const [a, b] of VI) if (m.toLowerCase().indexOf(a.toLowerCase()) >= 0) return b; return m; };
  function toast(msg, err) { const t = document.createElement("div"); t.className = "t" + (err ? " err" : ""); t.textContent = msg; document.getElementById("toast").appendChild(t); setTimeout(() => t.remove(), err ? 5500 : 2600); }

  // ---------- Kết nối Supabase ----------
  async function raw(path, o) {
    o = o || {};
    const h = { apikey: C.SUPABASE_KEY, "Content-Type": "application/json" };
    if (o.auth !== false && session) h.Authorization = "Bearer " + session.access_token;
    if (o.prefer) h.Prefer = o.prefer;
    const r = await fetch(base + path, { method: o.method || "GET", headers: h, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
    const t = await r.text(); let d = null;
    try { d = t ? JSON.parse(t) : null; } catch (e) { d = t; }
    return { r, d };
  }
  function mkErr(x) {
    const d = x.d; let m = d && typeof d === "object" ? (d.msg || d.message || d.error_description || d.error) : null;
    if (d && d.code === "23505") m = "duplicate key";
    const e = new Error(vi(m || ("Lỗi " + x.r.status))); e.status = x.r.status; return e;
  }
  async function api(path, o) {
    let x = await raw(path, o);
    if (x.r.status === 401 && (o || {}).auth !== false && session && session.refresh_token) { if (await refresh()) x = await raw(path, o); }
    if (!x.r.ok) throw mkErr(x);
    return x.d;
  }
  const rpc = (fn, body) => api("/rest/v1/rpc/" + fn, { method: "POST", body: body });
  function setSession(d) { session = { access_token: d.access_token, refresh_token: d.refresh_token, user: d.user }; localStorage.setItem("cm_session", JSON.stringify(session)); }
  function resetData() { Object.assign(S, { profile: null, schools: [], classes: [], students: [], cur: "", rules: [], weeks: [], entries: [], week: "", joins: [], me: null, mine: null, mineEntries: [], mineWeeks: [], joinReq: null, edit: null, tab: "home" }); localStorage.removeItem("cm_cur"); }
  function clearSession() { session = null; localStorage.removeItem("cm_session"); resetData(); }
  async function refresh() {
    try { const x = await raw("/auth/v1/token?grant_type=refresh_token", { method: "POST", auth: false, body: { refresh_token: session.refresh_token } }); if (!x.r.ok) throw new Error("x"); setSession(x.d); return true; }
    catch (e) { clearSession(); return false; }
  }

  // ---------- Tính điểm ----------
  const GR = [["A+", 95], ["A", 90], ["B+", 85], ["B", 80], ["C+", 75], ["C", 65]];
  const grade = t => { for (const [g, m] of GR) if (t >= m) return g; return "D"; };
  const r1 = x => Math.round(x * 10) / 10, sgn = x => (x > 0 ? "+" : "") + x, pad = n => String(n).padStart(2, "0");
  const fmt = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const today = () => fmt(new Date());
  const addDays = (s, n) => { const d = new Date(s + "T00:00:00"); d.setDate(d.getDate() + n); return fmt(d); };
  const DEFAULT_RULES = [["Không hoàn thành nhiệm vụ học tập", "A", -5], ["Không nghiêm túc trong giờ", "A", -3], ["Không trực nhật", "B", -10], ["Không tham gia lao động theo phân công", "B", -5], ["Thành tích học tập tốt", "A", 3], ["Tham gia hoạt động tập thể", "B", 2]];
  function totals(entries, sid, wid) {
    let a = 0, b = 0;
    for (const e of entries) if (e.student_id === sid && e.week_id === wid) { if (e.grp === "A") a += +e.points; else b += +e.points; }
    const A = r1(Math.max(0, Math.min(60, 60 + a))), B = r1(Math.max(0, Math.min(40, 40 + b)));
    return { A, B, t: r1(A + B) };
  }
  const cls = () => S.classes.find(c => c.id === S.cur);
  const cw = () => S.weeks.find(w => w.id === S.week);
  const prevWeek = () => { const c = cw(); return c ? S.weeks.find(w => w.number === c.number - 1) : null; };
  const schoolName = c => (c && c.schools && c.schools.name) || "(chưa có trường)";
  const clsLabel = c => "Lớp " + c.name + " · " + schoolName(c) + " · " + c.school_year;
  function ranking() {
    const rows = S.students.filter(s => !s.archived).map(s => Object.assign({ s }, totals(S.entries, s.id, S.week)));
    rows.sort((x, y) => y.t - x.t || x.s.full_name.localeCompare(y.s.full_name, "vi"));
    rows.forEach((r, i) => { r.k = i && rows[i - 1].t === r.t ? rows[i - 1].k : i + 1; r.g = grade(r.t); });
    const pw = prevWeek();
    rows.forEach(r => { r.d = pw ? r1(r.t - totals(S.entries, r.s.id, pw.id).t) : null; });
    return rows;
  }
  const arrow = d => d == null ? "—" : d > 0 ? "▲ " + d : d < 0 ? "▼ " + (-d) : "＝";

  // ---------- Nạp dữ liệu ----------
  async function loadProfile() { const d = await api("/rest/v1/profiles?select=*&id=eq." + enc(session.user.id)); S.profile = d && d[0] ? d[0] : null; }
  async function loadStudents() {
    S.students = S.cur ? await api("/rest/v1/students?select=*&class_id=eq." + enc(S.cur) + "&order=team.asc,full_name.asc") : [];
    localStorage.setItem("cm_cur", S.cur || "");
  }
  async function loadEntries() {
    const c = cw(), ids = []; if (c) { ids.push(c.id); const p = prevWeek(); if (p) ids.push(p.id); }
    S.entries = ids.length ? await api("/rest/v1/score_entries?select=*&week_id=in.(" + ids.join(",") + ")&order=created_at.desc") : [];
  }
  async function loadScoring() {
    if (!S.cur) { S.rules = []; S.weeks = []; S.entries = []; S.week = ""; return; }
    const cur = await rpc("ensure_week", { p_class: S.cur });
    S.rules = await api("/rest/v1/rules?select=*&class_id=eq." + enc(S.cur) + "&order=created_at.asc");
    S.weeks = await api("/rest/v1/weeks?select=*&class_id=eq." + enc(S.cur) + "&order=number.asc");
    if (!S.weeks.some(w => w.id === S.week)) S.week = cur;
    await loadEntries();
  }
  async function loadJoins() { S.joins = S.cur ? await api("/rest/v1/join_requests?select=*&class_id=eq." + enc(S.cur) + "&status=eq.pending&order=created_at.asc") : []; }
  async function loadClassData() { await loadStudents(); await loadScoring(); await loadJoins(); }
  async function loadTeacher() {
    S.schools = await api("/rest/v1/schools?select=*&order=name.asc");
    S.classes = await api("/rest/v1/classes?select=*,schools(name)&order=name.asc");
    if (!S.classes.some(c => c.id === S.cur)) S.cur = S.classes[0] ? S.classes[0].id : "";
    await loadClassData();
  }
  async function loadStudentSide() {
    const st = await api("/rest/v1/students?select=*&user_id=eq." + enc(S.profile.id));
    S.me = st[0] || null; S.mine = null; S.mineEntries = []; S.mineWeeks = []; S.joinReq = null;
    if (S.me) {
      const cl = await api("/rest/v1/classes?select=*,schools(name)&id=eq." + enc(S.me.class_id)); S.mine = cl[0] || null;
      S.mineWeeks = await api("/rest/v1/weeks?select=*&class_id=eq." + enc(S.me.class_id) + "&order=number.asc");
      S.mineEntries = await api("/rest/v1/score_entries?select=*&student_id=eq." + enc(S.me.id) + "&order=created_at.desc");
    } else {
      const r = await api("/rest/v1/join_requests?select=*&user_id=eq." + enc(S.profile.id) + "&order=created_at.desc&limit=1"); S.joinReq = r[0] || null;
    }
  }
  async function loadAll() { await loadProfile(); if (!S.profile) return; if (S.profile.role === "teacher") await loadTeacher(); else await loadStudentSide(); }
  async function boot() {
    if (cfgOk() && session) { try { await loadAll(); } catch (e) { if (e.status === 401) clearSession(); else toast(e.message, true); } }
    S.ready = true; render();
  }

  // ---------- Giao diện chung ----------
  function setupView() { return '<div class="wrap"><div class="banner"><h1>CLASSMATE</h1><div class="k">Website chưa được nối với database</div></div><div class="card"><p>Mở file <b>config.js</b> trên GitHub, dán địa chỉ dự án Supabase và khóa công khai (<b>sb_publishable_...</b>), lưu (Commit) rồi chờ Vercel cập nhật khoảng 1 phút.</p></div></div>'; }
  function authView() {
    const up = S.authTab === "up";
    return '<div class="auth"><div class="aside"><div class="logo">CLASS<b>MATE</b></div><h2>Lớp học gọn gàng,<br>tiến bộ mỗi ngày</h2><div>Quản lý lớp, theo dõi điểm và rèn luyện.</div></div>' +
      '<form class="box" data-form="auth"><h1>' + (up ? "Tạo tài khoản" : "Đăng nhập") + '</h1>' +
      '<div class="tabs"><a data-act="authtab" data-v="in" class="' + (up ? "" : "on") + '">Đăng nhập</a><a data-act="authtab" data-v="up" class="' + (up ? "on" : "") + '">Đăng ký</a></div>' +
      (up ? '<input name="name" placeholder="Họ và tên" required><div class="tabs"><a data-act="authtype" data-v="teacher" class="' + (S.authType === "teacher" ? "on" : "") + '">Giáo viên</a><a data-act="authtype" data-v="student" class="' + (S.authType === "student" ? "on" : "") + '">Học sinh</a></div>' : "") +
      '<input name="email" type="email" placeholder="Email" required autocomplete="email" value="' + esc(S.lastEmail) + '"><input name="password" type="password" placeholder="Mật khẩu (từ 6 ký tự)" minlength="6" required autocomplete="' + (up ? "new-password" : "current-password") + '">' +
      (S.info ? '<div class="note">' + esc(S.info) + '</div>' : "") + '<button class="p">' + (up ? "Đăng ký" : "Đăng nhập") + '</button><a class="k" href="demo.html">Xem thử giao diện đầy đủ (dữ liệu mẫu, không được lưu)</a></form></div>';
  }
  function head() {
    let sel = "";
    if (S.profile && S.profile.role === "teacher" && S.classes.length)
      sel = '<select data-change="cur">' + S.classes.map(c => '<option value="' + esc(c.id) + '"' + (c.id === S.cur ? " selected" : "") + ">" + esc(clsLabel(c)) + "</option>").join("") + "</select>";
    return '<div class="top"><div class="logo">CLASS<b>MATE</b></div>' + sel + '<span class="k" style="color:#cbd5ee">' + esc(S.profile ? S.profile.full_name : "") + '</span><button data-act="logout">Đăng xuất</button></div>';
  }
  const teamOpts = sel => { let o = ""; for (let i = 1; i <= 6; i++) o += '<option value="' + i + '"' + (i === sel ? " selected" : "") + ">Tổ " + i + "</option>"; return o; };
  const schoolOpts = sel => S.schools.map(s => '<option value="' + esc(s.id) + '"' + (s.id === sel ? " selected" : "") + ">" + esc(s.name) + "</option>").join("");
  function weekBar() {
    if (!cw()) return "";
    return '<div class="row" style="margin-bottom:12px"><select data-change="week">' + S.weeks.slice().reverse().map(w => '<option value="' + esc(w.id) + '"' + (w.id === S.week ? " selected" : "") + ">Tuần " + w.number + " (" + esc(w.start_date) + " → " + esc(addDays(w.start_date, 6)) + ")" + (w.closed ? " · đã chốt" : " · đang diễn ra") + "</option>").join("") + "</select></div>";
  }
  const noClass = () => '<div class="card"><p>Bạn chưa có lớp. Hãy tạo lớp ở tab <b>Trường & lớp</b>.</p></div>';
  function codeCard(c) {
    return '<div class="card"><div class="k">Mã tham gia lớp (đưa mã này cho học sinh)</div><div class="row" style="margin-top:6px"><b style="font-size:26px;letter-spacing:3px">' + esc(c.join_code) + '</b><button data-act="copycode">Chép mã</button><button data-act="regen">Đổi mã</button></div></div>';
  }

  // ---------- Giáo viên ----------
  function homeView() {
    const c = cls();
    if (!c) return '<div class="banner"><h1>Chào mừng đến CLASSMATE</h1><div class="k">Hãy bắt đầu bằng việc tạo trường và lớp</div></div><div class="card"><p>1. Vào tab <b>Trường & lớp</b>, tạo trường rồi tạo lớp.<br>2. Sang tab <b>Học sinh</b> để thêm danh sách học sinh.<br>3. Đưa <b>mã lớp</b> cho học sinh để các em đăng ký và vào lớp.<br>4. Sang tab <b>Điểm</b> để ghi nhận điểm, xem <b>Xếp hạng</b> và <b>Tổng kết tuần</b>.</p></div>';
    const rows = ranking(), n = rows.length, avg = n ? r1(rows.reduce((a, r) => a + r.t, 0) / n) : 0, wk = cw();
    const ent = S.entries.filter(e => e.week_id === S.week).length, watch = rows.filter(r => r.g === "C" || r.g === "D" || (r.d != null && r.d < 0));
    const kv = (k, v, extra) => '<div class="card"><div class="k">' + k + '</div><div style="font-size:26px;font-weight:700">' + v + "</div>" + (extra || "") + "</div>";
    return '<div class="banner"><h1>Lớp ' + esc(c.name) + '</h1><div class="k">' + esc(schoolName(c)) + " · Năm học " + esc(c.school_year) + (wk ? " · Tuần " + wk.number : "") + "</div></div>" + weekBar() +
      '<div class="grid">' + kv("Sĩ số", n) + kv("Điểm TB lớp trong tuần", avg) + kv("Ghi nhận trong tuần", ent) + kv("Yêu cầu vào lớp chờ xác nhận", S.joins.length, S.joins.length ? '<button data-act="tab" data-v="tg" class="p" style="margin-top:6px">Xem ngay</button>' : "") + "</div>" + codeCard(c) +
      '<div class="two"><div class="card"><h2>Top 5 trong tuần</h2>' + (rows.length ? "<table><tbody>" + rows.slice(0, 5).map(r => "<tr><td>" + r.k + "</td><td>" + esc(r.s.full_name) + "</td><td><b>" + r.t + "</b></td><td>" + r.g + "</td></tr>").join("") + "</tbody></table>" : '<div class="k">Chưa có học sinh</div>') + '</div><div class="card"><h2>Cần được quan tâm, hỗ trợ (' + watch.length + ")</h2>" +
      (watch.length ? watch.slice(0, 8).map(r => "<div>" + esc(r.s.full_name) + ' <span class="k">' + (r.d != null && r.d < 0 ? "điểm giảm " + (-r.d) : "") + (r.g === "C" || r.g === "D" ? (r.d != null && r.d < 0 ? "; " : "") + "xếp loại " + r.g : "") + "</span></div>").join("") : '<div class="k">Hiện chưa có</div>') + "</div></div>";
  }
  function lopView() {
    const me = S.profile.id;
    const bySchool = S.schools.map(s => {
      const L = S.classes.filter(c => c.school_id === s.id), editing = S.edit && S.edit.t === "school" && S.edit.id === s.id;
      return '<div class="card"><div class="row sp"><b style="font-size:16px">' + esc(s.name) + "</b>" + (s.created_by === me ? '<button data-act="edit" data-t="school" data-id="' + esc(s.id) + '">Sửa thông tin trường</button>' : '<span class="k">(trường do giáo viên khác tạo)</span>') + "</div>" +
        '<div class="k" style="margin:4px 0 8px">' + esc(s.address || "Chưa có địa chỉ") + (s.phone ? " · " + esc(s.phone) : "") + (s.note ? " · " + esc(s.note) : "") + "</div>" +
        (editing ? '<form class="g" data-form="school-edit" data-id="' + esc(s.id) + '"><div class="two"><input name="name" value="' + esc(s.name) + '" required><input name="address" value="' + esc(s.address) + '" placeholder="Địa chỉ"></div><div class="two"><input name="phone" value="' + esc(s.phone) + '" placeholder="Số điện thoại"><input name="note" value="' + esc(s.note) + '" placeholder="Ghi chú"></div><div class="row"><button class="p">Lưu</button><button type="button" data-act="cancel">Hủy</button></div></form>' : "") +
        (L.length ? L.map(c => {
          const ce = S.edit && S.edit.t === "class" && S.edit.id === c.id;
          return '<div style="border-top:1px solid var(--bd);padding:8px 0"><div class="row sp"><span><b>Lớp ' + esc(c.name) + "</b> · " + esc(c.school_year) + " · mã <b>" + esc(c.join_code) + "</b>" + (c.id === S.cur ? ' <span class="tag">Đang xem</span>' : "") + '</span><span class="row"><button class="p" data-act="enter" data-id="' + esc(c.id) + '">Vào lớp</button><button data-act="edit" data-t="class" data-id="' + esc(c.id) + '">Sửa lớp</button></span></div>' +
            (ce ? '<form class="g" data-form="class-edit" data-id="' + esc(c.id) + '"><div class="two"><input name="name" value="' + esc(c.name) + '" required><select name="school">' + schoolOpts(c.school_id) + '</select></div><input name="year" value="' + esc(c.school_year) + '" required><div class="row"><button class="p">Lưu</button><button type="button" data-act="cancel">Hủy</button></div></form>' : "") + "</div>";
        }).join("") : '<div class="k">Chưa có lớp ở trường này</div>') + "</div>";
    }).join("");
    return (bySchool || '<div class="card"><p>Bạn chưa có trường nào. Hãy tạo trường trước, rồi tạo lớp.</p></div>') +
      '<div class="card"><h2>Tạo trường mới</h2><form class="g" data-form="school-new"><div class="two"><input name="name" placeholder="Tên trường" required><input name="address" placeholder="Địa chỉ"></div><div class="two"><input name="phone" placeholder="Số điện thoại"><input name="note" placeholder="Ghi chú"></div><button class="p">Tạo trường</button></form></div>' +
      '<div class="card"><h2>Tạo lớp mới</h2>' + (S.schools.length ? '<form class="g" data-form="class-new"><div class="two"><input name="name" placeholder="Tên lớp (VD: 8A2, 7B1)" required><select name="school">' + schoolOpts("") + '</select></div><input name="year" placeholder="Năm học (VD: 2026–2027)" required><button class="p">Tạo lớp</button></form>' : '<div class="k">Hãy tạo trường trước.</div>') + "</div>";
  }
  function stuRows() {
    const q = S.q.trim().toLowerCase(), L = S.students.filter(s => (S.arch || !s.archived) && (!q || s.full_name.toLowerCase().indexOf(q) >= 0));
    if (!L.length) return '<tr><td colspan="4" class="k">Chưa có học sinh phù hợp</td></tr>';
    return L.map((s, i) => {
      if (S.edit && S.edit.t === "stu" && S.edit.id === s.id) return "<tr><td>" + (i + 1) + '</td><td colspan="3"><form class="row" data-form="stu-edit" data-id="' + esc(s.id) + '"><input name="name" value="' + esc(s.full_name) + '" required><select name="team">' + teamOpts(s.team) + '</select><button class="p">Lưu</button><button type="button" data-act="cancel">Hủy</button></form></td></tr>';
      return '<tr style="' + (s.archived ? "opacity:.55" : "") + '"><td>' + (i + 1) + "</td><td>" + esc(s.full_name) + (s.archived ? ' <span class="tag">đã lưu trữ</span>' : "") + (s.user_id ? ' <span class="tag" style="background:#e3f7d3;color:#256b00">đã có tài khoản</span>' : "") + "</td><td>Tổ " + s.team + '</td><td><button data-act="edit" data-t="stu" data-id="' + esc(s.id) + '">Sửa</button> <button data-act="' + (s.archived ? "restore" : "archive") + '" data-id="' + esc(s.id) + '">' + (s.archived ? "Khôi phục" : "Lưu trữ") + "</button></td></tr>";
    }).join("");
  }
  function hsView() {
    const c = cls(); if (!c) return noClass();
    const n = S.students.filter(s => !s.archived).length;
    return '<div class="banner"><h1>Lớp ' + esc(c.name) + '</h1><div class="k">' + esc(schoolName(c)) + " · Năm học " + esc(c.school_year) + " · " + n + " học sinh</div></div>" +
      '<div class="card"><h2>Thêm học sinh</h2><form class="g" data-form="stu-new"><div class="two"><input name="name" placeholder="Họ và tên" required><select name="team">' + teamOpts(1) + '</select></div><button class="p">Thêm</button></form></div>' +
      '<div class="card"><h2>Thêm nhiều học sinh cùng lúc</h2><form class="g" data-form="stu-bulk"><textarea name="names" placeholder="Mỗi dòng một họ tên (có thể dán từ Excel)"></textarea><div class="row"><select name="team">' + teamOpts(1) + '</select><span class="k">Tổ áp dụng cho cả danh sách</span></div><button class="p">Thêm danh sách</button></form></div>' +
      '<div class="card"><div class="row sp"><h2 style="margin:0">Danh sách học sinh</h2><span class="row"><input id="q" placeholder="Tìm theo tên" value="' + esc(S.q) + '"><label class="k"><input type="checkbox" data-change="arch"' + (S.arch ? " checked" : "") + '> Hiện cả đã lưu trữ</label></span></div><table><thead><tr><th>STT</th><th>Họ và tên</th><th>Tổ</th><th></th></tr></thead><tbody id="rows">' + stuRows() + "</tbody></table></div>";
  }
  function diemView() {
    const c0 = cls(); if (!c0) return noClass();
    const c = cw(), open = c && !c.closed, name = {};
    S.students.forEach(s => { name[s.id] = s.full_name; });
    const act = S.students.filter(s => !s.archived), rules = S.rules.filter(x => x.active), list = S.entries.filter(e => e.week_id === S.week);
    const d0 = c ? (today() < c.start_date ? c.start_date : today() > addDays(c.start_date, 6) ? addDays(c.start_date, 6) : today()) : today();
    return weekBar() + (open ? '<div class="card"><h2>Ghi nhận điểm</h2>' + (act.length ? '<form class="g" data-form="entry-new"><div class="two"><select name="student">' + act.map(s => '<option value="' + esc(s.id) + '">' + esc(s.full_name) + " (Tổ " + s.team + ")</option>").join("") + '</select><select name="rule"><option value="">Khác (tự nhập bên dưới)</option>' + rules.map(x => '<option value="' + esc(x.id) + '">' + esc(x.title) + " (" + sgn(+x.points) + ")</option>").join("") + '</select></div><div class="k">Chỉ điền 3 ô dưới đây khi chọn "Khác":</div><div class="two"><input name="title" placeholder="Nội dung"><input name="points" type="number" step="0.5" min="-20" max="20" placeholder="Điểm +/- (VD: -2 hoặc 3)"></div><div class="two"><select name="grp"><option value="A">Nhóm học tập & thái độ</option><option value="B">Nhóm vệ sinh & trách nhiệm</option></select><input name="date" type="date" value="' + d0 + '" min="' + esc(c.start_date) + '" max="' + esc(addDays(c.start_date, 6)) + '"></div><input name="note" placeholder="Ghi chú (không bắt buộc)"><button class="p">Ghi nhận</button></form>' : '<div class="k">Lớp chưa có học sinh. Hãy thêm học sinh ở tab Học sinh.</div>') + "</div>" : '<div class="note">Tuần này đã chốt, chỉ xem.</div>') +
      '<div class="card"><h2>Ghi nhận trong tuần (' + list.length + ")</h2>" + (list.length ? "<table><thead><tr><th>Ngày</th><th>Học sinh</th><th>Nội dung</th><th>Điểm</th><th></th></tr></thead><tbody>" + list.map(e => "<tr><td>" + esc(e.entry_date) + "</td><td>" + esc(name[e.student_id] || "(đã lưu trữ)") + "</td><td>" + esc(e.title) + (e.note ? ' <span class="k">· ' + esc(e.note) + "</span>" : "") + "</td><td><b>" + sgn(+e.points) + '</b> <span class="k">' + (e.grp === "A" ? "HT&TĐ" : "VS&TN") + "</span></td><td>" + (open ? '<button class="no" data-act="delentry" data-id="' + esc(e.id) + '">Xóa</button>' : "") + "</td></tr>").join("") + "</tbody></table>" : '<div class="k">Chưa có ghi nhận nào</div>') + "</div>" +
      '<div class="card"><h2>Quy tắc điểm</h2>' + (S.rules.length ? "<table><tbody>" + S.rules.map(x => '<tr style="' + (x.active ? "" : "opacity:.5") + '"><td>' + esc(x.title) + "</td><td>" + (x.grp === "A" ? "Học tập & thái độ" : "Vệ sinh & trách nhiệm") + "</td><td><b>" + sgn(+x.points) + '</b></td><td><button data-act="' + (x.active ? "ruleoff" : "ruleon") + '" data-id="' + esc(x.id) + '">' + (x.active ? "Tắt" : "Bật") + "</button></td></tr>").join("") + "</tbody></table>" : '<div class="row"><span class="k">Lớp chưa có quy tắc.</span><button class="p" data-act="mkrules">Tạo quy tắc mẫu</button></div>') +
      '<form class="g" data-form="rule-new" style="margin-top:12px"><div class="k">Thêm quy tắc mới</div><div class="two"><input name="title" placeholder="Nội dung quy tắc" required><input name="points" type="number" step="0.5" min="-20" max="20" placeholder="Điểm +/-" required></div><select name="grp"><option value="A">Nhóm học tập & thái độ (60 điểm)</option><option value="B">Nhóm vệ sinh & trách nhiệm (40 điểm)</option></select><button class="p">Thêm quy tắc</button></form></div>';
  }
  function xhView() {
    if (!cls()) return noClass();
    const rows = ranking();
    return weekBar() + '<div class="card"><h2>Bảng xếp hạng</h2><table><thead><tr><th>Hạng</th><th>Họ và tên</th><th>Tổ</th><th>Học tập & thái độ /60</th><th>Vệ sinh & trách nhiệm /40</th><th>Tổng</th><th>Xếp loại</th><th>So với tuần trước</th></tr></thead><tbody>' +
      (rows.length ? rows.map(r => "<tr><td>" + r.k + "</td><td>" + esc(r.s.full_name) + "</td><td>" + r.s.team + "</td><td>" + r.A + "</td><td>" + r.B + "</td><td><b>" + r.t + "</b></td><td>" + r.g + "</td><td>" + arrow(r.d) + "</td></tr>").join("") : '<tr><td colspan="8" class="k">Chưa có học sinh</td></tr>') + "</tbody></table></div>";
  }
  function tkView() {
    if (!cls()) return noClass();
    const c = cw(), rows = ranking(), n = rows.length, avg = n ? r1(rows.reduce((a, r) => a + r.t, 0) / n) : 0, dist = {};
    rows.forEach(r => { dist[r.g] = (dist[r.g] || 0) + 1; });
    const ent = S.entries.filter(e => e.week_id === S.week), plus = ent.filter(e => +e.points > 0).length;
    const watch = rows.filter(r => r.g === "C" || r.g === "D" || (r.d != null && r.d < 0)), up = rows.filter(r => r.d != null && r.d > 0);
    return weekBar() + '<div class="card"><h2>Tổng kết tuần ' + (c ? c.number : "") + '</h2><div class="two"><div><div class="k">Điểm trung bình lớp</div><b style="font-size:26px">' + avg + '</b></div><div><div class="k">Ghi nhận trong tuần</div><b style="font-size:26px">' + ent.length + '</b> <span class="k">(' + plus + " cộng, " + (ent.length - plus) + " trừ)</span></div></div><div style=\"margin-top:10px\">" +
      ["A+", "A", "B+", "B", "C+", "C", "D"].map(g => '<span class="tag" style="margin-right:6px">' + g + ": " + (dist[g] || 0) + "</span>").join("") + "</div>" +
      (c && !c.closed ? '<div style="margin-top:14px"><button class="p" data-act="closeweek">Chốt tuần ' + c.number + " và bắt đầu tuần " + (c.number + 1) + '</button><div class="k" style="margin-top:6px">Sau khi chốt, tuần này bị khóa (không thêm hay xóa được); tuần mới bắt đầu lại từ điểm gốc. Dữ liệu cũ được giữ nguyên.</div></div>' : '<div class="note" style="margin-top:12px">Tuần này đã chốt.</div>') + "</div>" +
      '<div class="two"><div class="card"><h2>Có tiến bộ so với tuần trước (' + up.length + ")</h2>" + (up.length ? up.slice(0, 10).map(r => "<div>" + esc(r.s.full_name) + ' <span class="k">▲ ' + r.d + "</span></div>").join("") : '<div class="k">Chưa có dữ liệu so sánh</div>') +
      '</div><div class="card"><h2>Cần được quan tâm, hỗ trợ (' + watch.length + ")</h2>" + (watch.length ? watch.slice(0, 10).map(r => "<div>" + esc(r.s.full_name) + ' <span class="k">' + (r.d != null && r.d < 0 ? "điểm giảm " + (-r.d) : "") + (r.g === "C" || r.g === "D" ? (r.d != null && r.d < 0 ? "; " : "") + "xếp loại " + r.g : "") + "</span></div>").join("") : '<div class="k">Hiện chưa có</div>') + "</div></div>";
  }
  const KIND = { exact_unique: "trùng tên hoàn toàn với 1 hồ sơ (chưa chắc cùng một người)", exact_multi: "trùng tên với nhiều hồ sơ", similar: "tên gần giống", none: "không tìm thấy hồ sơ phù hợp", linked: "trùng tên với hồ sơ đã liên kết tài khoản khác" };
  function tgView() {
    const c = cls(); if (!c) return noClass();
    const byId = {}; S.students.forEach(s => { byId[s.id] = s; });
    return codeCard(c) + '<div class="card"><h2>Yêu cầu vào lớp cần xác minh (' + S.joins.length + ')</h2><div class="k" style="margin-bottom:8px">Hệ thống không tự ghép tài khoản chỉ theo tên. Bạn đối chiếu rồi chọn liên kết với đúng hồ sơ.</div>' +
      (S.joins.length ? S.joins.map(j => '<div style="border-top:1px solid var(--bd);padding:10px 0"><b>' + esc(j.full_name) + '</b> <span class="k">· ' + esc(KIND[j.kind] || j.kind) + "</span>" +
        (j.candidates.length ? j.candidates.map(id => { const s = byId[id]; return s ? '<div class="row" style="margin:6px 0 0"><span style="font-size:14px">' + esc(s.full_name) + " · Tổ " + s.team + (s.user_id ? " · <b>đã có tài khoản</b>" : "") + '</span><button class="p" data-act="jlink" data-id="' + esc(j.id) + '" data-s="' + esc(s.id) + '"' + (s.user_id ? " disabled" : "") + ">Liên kết với hồ sơ này</button></div>" : ""; }).join("") : "") +
        '<div class="row" style="margin:8px 0 0"><select id="jt-' + esc(j.id) + '">' + teamOpts(1) + '</select><button data-act="jnew" data-id="' + esc(j.id) + '">Tạo hồ sơ mới</button><button class="no" data-act="jrej" data-id="' + esc(j.id) + '">Từ chối</button></div></div>').join("") : '<div class="k">Không có yêu cầu nào đang chờ</div>') + "</div>";
  }
  function teacherView() {
    const T = [["home", "Trang chủ"], ["lop", "Trường & lớp"], ["hs", "Học sinh"], ["diem", "Điểm"], ["xh", "Xếp hạng"], ["tk", "Tổng kết tuần"], ["tg", "Tham gia lớp" + (S.joins.length ? " (" + S.joins.length + ")" : "")]];
    const v = { home: homeView, lop: lopView, hs: hsView, diem: diemView, xh: xhView, tk: tkView, tg: tgView }[S.tab] || homeView;
    return head() + '<div class="wrap"><div class="tabs">' + T.map(t => '<a data-act="tab" data-v="' + t[0] + '" class="' + (S.tab === t[0] ? "on" : "") + '">' + esc(t[1]) + "</a>").join("") + "</div>" + v() + "</div>";
  }

  // ---------- Học sinh ----------
  function chart(vals, labs) {
    const n = vals.length, lo = Math.max(0, Math.floor((Math.min.apply(null, vals) - 3) / 5) * 5), X = i => 46 + (n > 1 ? i * (246 / (n - 1)) : 123), Y = v => 118 - (v - lo) / (100 - lo) * 92;
    let g = ""; [0, .5, 1].forEach(f => { const y = lo + (100 - lo) * f; g += '<line x1="42" x2="300" y1="' + Y(y) + '" y2="' + Y(y) + '" stroke="#9aa6bd" stroke-opacity=".3"/><text x="38" y="' + (Y(y) + 3) + '" font-size="8" text-anchor="end" fill="#9aa6bd">' + Math.round(y) + "</text>"; });
    vals.forEach((v, i) => { if (i) g += '<line x1="' + X(i - 1) + '" y1="' + Y(vals[i - 1]) + '" x2="' + X(i) + '" y2="' + Y(v) + '" stroke="' + (v > vals[i - 1] ? "#19A35B" : v < vals[i - 1] ? "#FF5A1F" : "#9aa6bd") + '" stroke-width="2.5"/>'; });
    vals.forEach((v, i) => { g += '<circle cx="' + X(i) + '" cy="' + Y(v) + '" r="4" fill="' + (i === n - 1 ? "#D4F53C" : "#2F5BFF") + '" stroke="#fff"/><text x="' + X(i) + '" y="' + (Y(v) - 8) + '" font-size="8.5" font-weight="600" text-anchor="middle" fill="currentColor">' + v + '</text><text x="' + X(i) + '" y="134" font-size="8" text-anchor="middle" fill="#9aa6bd">' + esc(labs[i]) + "</text>"; });
    return '<svg viewBox="0 0 310 160" width="100%" style="color:var(--tx)">' + g + '<text x="170" y="150" font-size="8" text-anchor="middle" fill="#9aa6bd">Tuần (* đang diễn ra)</text><text transform="translate(8,75) rotate(-90)" font-size="8" text-anchor="middle" fill="#9aa6bd">Điểm tổng (thang 100)</text></svg><div class="k">Đường <span style="color:#19A35B">xanh</span>: tăng so với tuần trước · <span style="color:#FF5A1F">cam</span>: giảm · xám: giữ nguyên. Trục dọc bắt đầu từ ' + lo + ".</div>";
  }
  function joinForm() {
    const j = S.joinReq;
    return '<div class="card"><h2>Tham gia lớp bằng mã</h2>' + (j && j.status === "rejected" ? '<div class="note">Yêu cầu trước của bạn (' + esc(j.class_label) + ") chưa được giáo viên chấp nhận. Hãy kiểm tra lại họ tên và mã lớp, rồi gửi lại.</div>" : "") +
      '<p class="k">Nhập mã lớp do giáo viên cung cấp và họ tên đúng như trong danh sách lớp. Giáo viên sẽ đối chiếu và xác nhận trước khi bạn xem được dữ liệu.</p><form class="g" data-form="join-req"><input name="code" placeholder="Mã lớp (6 ký tự)" maxlength="12" style="text-transform:uppercase" value="' + esc(S.jf.code) + '" required><input name="name" placeholder="Họ và tên đầy đủ" value="' + esc(S.jf.name || S.profile.full_name) + '" required><button class="p">Gửi yêu cầu vào lớp</button></form></div>';
  }
  function studentView() {
    if (!S.me) {
      const j = S.joinReq;
      return head() + '<div class="wrap"><div class="banner"><h1>Xin chào, ' + esc(S.profile.full_name) + '</h1><div class="k">Tài khoản học sinh</div></div>' +
        (j && j.status === "pending" ? '<div class="card"><h2>Đang chờ giáo viên xác nhận</h2><p>Yêu cầu vào <b>' + esc(j.class_label) + '</b> đã được gửi. Khi giáo viên xác nhận, bạn sẽ xem được điểm và thông tin lớp. Trong lúc chờ bạn chưa xem được dữ liệu nội bộ của lớp.</p><button data-act="reload">Kiểm tra lại</button></div>' : joinForm()) + "</div>";
    }
    const c = S.mine, ws = S.mineWeeks, es = S.mineEntries;
    if (!c || !ws.length) return head() + '<div class="wrap"><div class="banner"><h1>Xin chào, ' + esc(S.me.full_name) + '</h1><div class="k">' + (c ? esc(clsLabel(c)) : "") + '</div></div><div class="card"><p>Bạn đã vào lớp. Giáo viên chưa bắt đầu ghi nhận điểm, hãy quay lại sau.</p><button data-act="reload">Tải lại</button></div></div>';
    const series = ws.map(w => totals(es, S.me.id, w.id).t), cur = ws[ws.length - 1], tt = totals(es, S.me.id, cur.id), thisWeek = es.filter(e => e.week_id === cur.id), bad = es.filter(e => +e.points < 0).slice(0, 8);
    const kv = (k, v) => '<div class="card"><div class="k">' + k + '</div><div style="font-size:26px;font-weight:700">' + v + "</div></div>";
    return head() + '<div class="wrap"><div class="banner"><h1>Xin chào, ' + esc(S.me.full_name) + '</h1><div class="k">' + esc(clsLabel(c)) + " · Tổ " + S.me.team + " · Tuần " + cur.number + '</div></div><div class="grid">' + kv("Điểm tổng tuần này", tt.t + " / 100") + kv("Học tập & thái độ", tt.A + " / 60") + kv("Vệ sinh & trách nhiệm", tt.B + " / 40") + kv("Xếp loại", grade(tt.t)) + "</div>" +
      '<div class="card"><h2>Điểm của tôi theo tuần</h2>' + chart(series, ws.map((w, i) => "T" + w.number + (i === ws.length - 1 ? "*" : ""))) + "</div>" +
      '<div class="two"><div class="card"><h2>Ghi nhận tuần này (' + thisWeek.length + ")</h2>" + (thisWeek.length ? thisWeek.map(e => "<div>" + esc(e.entry_date) + " · " + esc(e.title) + " <b>" + sgn(+e.points) + "</b></div>").join("") : '<div class="k">Chưa có ghi nhận nào</div>') + '</div><div class="card"><h2>Điều cần cải thiện</h2>' + (bad.length ? bad.map(e => "<div>" + esc(e.title) + ' <span class="k">' + esc(e.entry_date) + " · " + sgn(+e.points) + "</span></div>").join("") : '<div class="k">Chưa có điều nào, hãy tiếp tục phát huy!</div>') + "</div></div></div>";
  }

  function render() {
    if (!S.ready) { $app.innerHTML = '<div class="wrap"><div class="k">Đang tải...</div></div>'; return; }
    if (!cfgOk()) { $app.innerHTML = setupView(); return; }
    if (!session || !S.profile) { $app.innerHTML = authView(); return; }
    $app.innerHTML = S.profile.role === "teacher" ? teacherView() : studentView();
  }

  // ---------- Thao tác ----------
  async function run(fn, okMsg) { try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(e.message, true); } finally { render(); } }
  const fv = (f, k) => String(f.get(k) || "").trim();
  const pts = v => { const p = parseFloat(v); if (isNaN(p) || p === 0 || Math.abs(p) > 20) throw new Error("Điểm phải khác 0 và tối đa ±20"); return p; };
  async function handleForm(name, f, el) {
    const id = el.getAttribute("data-id");
    if (name === "auth") return run(async () => {
      const email = fv(f, "email"), pw = String(f.get("password") || ""); S.lastEmail = email;
      if (S.authTab === "up") {
        const x = await raw("/auth/v1/signup", { method: "POST", auth: false, body: { email, password: pw, data: { full_name: fv(f, "name"), account_type: S.authType } } });
        if (!x.r.ok) throw mkErr(x);
        if (x.d && x.d.access_token) setSession(x.d); else { S.info = "Đã gửi thư xác nhận tới " + email + ". Hãy mở thư, bấm xác nhận rồi quay lại đăng nhập."; S.authTab = "in"; return; }
      } else { const y = await raw("/auth/v1/token?grant_type=password", { method: "POST", auth: false, body: { email, password: pw } }); if (!y.r.ok) throw mkErr(y); setSession(y.d); }
      S.info = ""; S.tab = "home"; await loadAll();
    });
    if (name === "school-new") return run(async () => {
      const n = fv(f, "name"); if (!n) throw new Error("Cần nhập tên trường");
      if (S.schools.some(s => s.name.toLowerCase() === n.toLowerCase())) throw new Error("Bạn đã có trường này");
      await api("/rest/v1/schools", { method: "POST", prefer: "return=minimal", body: { name: n, address: fv(f, "address"), phone: fv(f, "phone"), note: fv(f, "note") } }); await loadTeacher();
    }, "Đã tạo trường");
    if (name === "school-edit") return run(async () => { await api("/rest/v1/schools?id=eq." + enc(id), { method: "PATCH", body: { name: fv(f, "name"), address: fv(f, "address"), phone: fv(f, "phone"), note: fv(f, "note") } }); S.edit = null; await loadTeacher(); }, "Đã lưu thông tin trường");
    if (name === "class-new") return run(async () => { S.cur = await rpc("create_class", { p_school: fv(f, "school"), p_name: fv(f, "name"), p_year: fv(f, "year") }); S.week = ""; S.tab = "hs"; await loadTeacher(); }, "Đã tạo lớp. Hãy thêm học sinh");
    if (name === "class-edit") return run(async () => { await api("/rest/v1/classes?id=eq." + enc(id), { method: "PATCH", body: { name: fv(f, "name"), school_year: fv(f, "year"), school_id: fv(f, "school") } }); S.edit = null; await loadTeacher(); }, "Đã lưu thông tin lớp");
    if (name === "stu-new") return run(async () => { await api("/rest/v1/students", { method: "POST", prefer: "return=minimal", body: { class_id: S.cur, full_name: fv(f, "name"), team: +fv(f, "team") } }); await loadStudents(); }, "Đã thêm học sinh");
    if (name === "stu-bulk") return run(async () => {
      const have = {}; S.students.forEach(s => { have[s.full_name.toLowerCase()] = 1; }); const rows = []; let skip = 0;
      fv(f, "names").split(/\r?\n/).forEach(l => { l = l.trim().replace(/\s+/g, " "); if (!l) return; const k = l.toLowerCase(); if (have[k]) { skip++; return; } have[k] = 1; rows.push({ class_id: S.cur, full_name: l, team: +fv(f, "team") }); });
      if (!rows.length) throw new Error("Không có tên mới để thêm" + (skip ? " (" + skip + " tên đã có trong lớp)" : ""));
      await api("/rest/v1/students", { method: "POST", prefer: "return=minimal", body: rows }); await loadStudents(); toast("Đã thêm " + rows.length + " học sinh" + (skip ? ", bỏ qua " + skip + " tên đã có" : ""));
    });
    if (name === "stu-edit") return run(async () => { await api("/rest/v1/students?id=eq." + enc(id), { method: "PATCH", body: { full_name: fv(f, "name"), team: +fv(f, "team") } }); S.edit = null; await loadStudents(); }, "Đã lưu");
    if (name === "entry-new") return run(async () => {
      const c = cw(); if (!c || c.closed) throw new Error("Tuần này đã chốt");
      const rule = S.rules.find(x => x.id === fv(f, "rule")); let title, grp, p;
      if (rule) { title = rule.title; grp = rule.grp; p = +rule.points; } else { title = fv(f, "title"); grp = fv(f, "grp"); if (!title) throw new Error('Chọn quy tắc, hoặc chọn "Khác" rồi nhập nội dung và điểm'); p = pts(fv(f, "points")); }
      await api("/rest/v1/score_entries", { method: "POST", prefer: "return=minimal", body: { class_id: S.cur, week_id: S.week, student_id: fv(f, "student"), rule_id: rule ? rule.id : null, title, grp, points: p, entry_date: fv(f, "date") || today(), note: fv(f, "note") } });
      await loadEntries();
    }, "Đã ghi nhận điểm");
    if (name === "rule-new") return run(async () => { const p = pts(fv(f, "points")); if (!fv(f, "title")) throw new Error("Cần nhập nội dung quy tắc"); await api("/rest/v1/rules", { method: "POST", prefer: "return=minimal", body: { class_id: S.cur, title: fv(f, "title"), grp: fv(f, "grp"), points: p } }); await loadScoring(); }, "Đã thêm quy tắc");
    if (name === "join-req") return run(async () => { S.jf = { code: fv(f, "code"), name: fv(f, "name") }; await rpc("request_join", { p_code: S.jf.code, p_name: S.jf.name }); S.jf = { code: "", name: "" }; await loadStudentSide(); }, "Đã gửi yêu cầu, hãy chờ giáo viên xác nhận");
  }
  async function handle(act, d) {
    if (act === "authtab") { S.authTab = d.v; S.info = ""; return render(); }
    if (act === "authtype") { S.authType = d.v; return render(); }
    if (act === "tab") { S.tab = d.v; S.edit = null; return run(async () => { if (d.v === "tg" && S.cur) await loadJoins(); }); }
    if (act === "edit") { S.edit = { t: d.t, id: d.id }; return render(); }
    if (act === "cancel") { S.edit = null; return render(); }
    if (act === "enter") return run(async () => { S.cur = d.id; S.tab = "hs"; S.week = ""; await loadClassData(); });
    if (act === "archive" || act === "restore") return run(async () => { await api("/rest/v1/students?id=eq." + enc(d.id), { method: "PATCH", body: { archived: act === "archive" } }); await loadStudents(); }, act === "archive" ? "Đã lưu trữ (dữ liệu vẫn được giữ)" : "Đã khôi phục");
    if (act === "delentry") return run(async () => { await api("/rest/v1/score_entries?id=eq." + enc(d.id), { method: "DELETE" }); await loadEntries(); }, "Đã xóa ghi nhận");
    if (act === "ruleoff" || act === "ruleon") return run(async () => { await api("/rest/v1/rules?id=eq." + enc(d.id), { method: "PATCH", body: { active: act === "ruleon" } }); await loadScoring(); });
    if (act === "mkrules") return run(async () => { await api("/rest/v1/rules", { method: "POST", prefer: "return=minimal", body: DEFAULT_RULES.map(x => ({ class_id: S.cur, title: x[0], grp: x[1], points: x[2] })) }); await loadScoring(); }, "Đã tạo quy tắc mẫu");
    if (act === "closeweek") { if (!window.confirm("Chốt tuần này? Sau khi chốt sẽ không thêm hoặc xóa ghi nhận của tuần này được nữa.")) return; return run(async () => { S.week = await rpc("close_week", { p_week: S.week }); await loadScoring(); S.tab = "tk"; }, "Đã chốt tuần, bắt đầu tuần mới"); }
    if (act === "regen") { if (!window.confirm("Đổi mã lớp? Mã cũ sẽ không dùng được nữa.")) return; return run(async () => { await rpc("regen_join_code", { p_class: S.cur }); await loadTeacher(); }, "Đã đổi mã lớp"); }
    if (act === "copycode") { const c = cls(); if (!c) return; try { await navigator.clipboard.writeText(c.join_code); toast("Đã chép mã " + c.join_code); } catch (e) { window.prompt("Chép mã lớp:", c.join_code); } return; }
    if (act === "jlink") return run(async () => { await rpc("approve_join", { p_request: d.id, p_student: d.s }); await loadClassData(); }, "Đã liên kết tài khoản với hồ sơ học sinh");
    if (act === "jnew") return run(async () => { const sel = document.getElementById("jt-" + d.id); await rpc("approve_join_new", { p_request: d.id, p_team: sel ? +sel.value : 1 }); await loadClassData(); }, "Đã tạo hồ sơ mới và liên kết");
    if (act === "jrej") return run(async () => { await rpc("reject_join", { p_request: d.id }); await loadJoins(); }, "Đã từ chối yêu cầu");
    if (act === "reload") return run(async () => { await loadStudentSide(); });
    if (act === "logout") { try { await raw("/auth/v1/logout", { method: "POST" }); } catch (e) { } clearSession(); return render(); }
  }
  document.addEventListener("click", e => { const a = e.target.closest("[data-act]"); if (a && !a.disabled) handle(a.getAttribute("data-act"), Object.assign({}, a.dataset)); });
  document.addEventListener("submit", e => { const f = e.target; if (f.getAttribute("data-form")) { e.preventDefault(); handleForm(f.getAttribute("data-form"), new FormData(f), f); } });
  document.addEventListener("change", e => {
    const t = e.target, k = t.getAttribute && t.getAttribute("data-change");
    if (k === "cur") run(async () => { S.cur = t.value; S.edit = null; S.week = ""; await loadClassData(); });
    if (k === "week") run(async () => { S.week = t.value; await loadEntries(); });
    if (k === "arch") { S.arch = t.checked; render(); }
  });
  document.addEventListener("input", e => { if (e.target.id === "q") { S.q = e.target.value; const r = document.getElementById("rows"); if (r) r.innerHTML = stuRows(); } });
  boot();
})();
