/* 差枚ビューア v2.5
 * v2.5追加（2026-12-07）: お気に入り期間（友達の要望④「任意をボタン化」）。
 *   任意は v2 からボタンだったが、押すたびに開始日・終了日の2回入力が
 *   必要だった。よく使う任意の範囲を1つ保存して、期間ボタンに
 *   「★ MM/DD〜MM/DD」として並べる。タップ1回でその範囲が開く。
 *   保存・削除は localStorage（端末ごと。トークンと同じ仕組み）。
 * v2.4追加（2026-12-07）: 日別履歴の上に差枚推移グラフ（友達の要望③）。
 *   上段=累計ライン、下段=日次バー（値域の桁が違うため別スケール）。
 *   期間が長い場合は自動集計（〜120日は日次、〜900日は7日単位、
 *   それ以上は30日単位）。グラフの列をタップすると、その区間の
 *   最終日の詳細を開く。期間に「直近14日」も追加（同じく友達の要望）。
 * v2.3変更（2026-11-29）: 日別詳細から 状態／スタート／前日最終スタート
 *   の3行を削除（取得側 v9.4 がその3項目の取得をやめたため。
 *   一覧CSVの12列レイアウト自体は互換のため残り、3列は空欄）。
 * v2.2追加（2026-11-28）: 日別詳細にスランプグラフの再描画
 *   （<ID>_series_all.csv の推移系列から SVG を描く。画像は保存しない）、
 *   機種全体モード（全台合計の日別内訳＝店の出方を見る集計）。
 * 4画面構成（承認済み設計 2026-11-23、v2.1追加 2026-11-25）:
 *   1. トークン入力のみ（保存済みなら自動スキップ）。デモは廃止。
 *   2. 機種一覧: 横断No.1バナー + 機種カード（最新日のNo.1と機種合計付き）
 *   3. 機種ページ: 従来UI + 機種切替タブ + 全件表示 + 並べ替え切替
 *      + プラス日ゼロの強調・絞り込み + 期間内最大単日の併記
 *   4. 日別詳細（v2.1）: 履歴・単日記録の行タップで、その日の
 *      BB/RB/確率/総回転数などを表示（差枚だけでは設定推測ができないため）
 * データ源: 非公開リポジトリ sldata19/slot-data
 *   machines.txt（ID,表示名,一覧URL。空行・#行は無視）が機種一覧を決める。
 *   各機種の通算CSV <ID>_sabai_all.csv（ヘッダ: 取得日,台番号,推定差枚,備考）
 *   詳細用に <ID>_all.csv（一覧の通算）と <ID>_detail_all.csv（回収分）も読む。
 * 機種の増減・並び順は machines.txt の行順だけが決める。ビューア側に
 * 機種の設定を持たない（PC側で1行増やすだけで一覧に自動で増える）。
 */
"use strict";

var REPO_CONTENTS = "https://api.github.com/repos/sldata19/slot-data/contents/";
var TOKEN_KEY = "slotViewerReadToken";
var PRESET_KEY = "slotViewerPresetPeriod"; // お気に入り期間 {from, to}（端末ごと）

var state = {
  token: null,
  machines: [],        // [{ id, name }]
  data: {},            // id -> rows [{ d, m, v }]
  details: {},         // id -> { "日付|台番号": 詳細オブジェクト }
  series: {},          // id -> { "日付|台番号": 推移系列の文字列 }
  dayDetail: null,     // 日別詳細の対象 { m, d }
  screen: "token",     // token | list | machine
  currentId: null,
  period: "all",
  preset: null,      // お気に入り期間 {from, to}（保存済みの場合のみ）
  mode: "total",
  digits: {},          // 選択中の末尾数字（空 = 絞り込みなし）
  sortDir: "desc",     // desc = 出てる順 / asc = 出てない順
  plusZeroOnly: false, // 期間合計モード: プラス日ゼロの台だけに絞る
  detailMachine: null, // ドリルダウン中の台番号
  latestDate: null     // 現在の機種のデータ最新日
};

function $(id) { return document.getElementById(id); }
function fmt(n) { return (n > 0 ? "+" : "") + n.toLocaleString("ja-JP"); }
function dayOf(dateStr) { return parseInt(dateStr.slice(8, 10), 10); }
function addDays(dateStr, n) {
  // UTC部品だけで計算する。toISOString() はUTC換算のため、JST深夜0時を
  // 基準にすると日付が前日にずれる（「昨日」が一昨日になるバグの原因）。
  var p = dateStr.split("-").map(Number);
  var t = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return t.getUTCFullYear() + "-" +
    String(t.getUTCMonth() + 1).padStart(2, "0") + "-" +
    String(t.getUTCDate()).padStart(2, "0");
}
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/* ---- machines.txt 解析: "ID,表示名,一覧URL" を1行1機種。空行・#行は無視。
 * URLにカンマは含まれない（サイトのURLは%エンコード済み）前提で3分割。 ---- */
function parseMachinesTxt(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  var out = [];
  text.split(/\r?\n/).forEach(function (line) {
    var l = line.trim();
    if (!l || l.charAt(0) === "#") return;
    var parts = l.split(",");
    if (parts.length < 2 || !parts[0].trim()) return;
    out.push({ id: parts[0].trim(), name: parts[1].trim() });
  });
  return out;
}

/* ---- CSV解析: 通算CSV（取得日,台番号,推定差枚,備考）。BOM付きUTF-8対応。
 * 推定差枚が空欄の行（読み取り失敗）はランキングから外す。 ---- */
function parseSabaiCsv(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  var lines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ""; });
  if (lines.length < 2) return [];
  var head = lines[0].split(",").map(function (h) { return h.trim(); });
  var iDate = head.indexOf("取得日"), iMach = head.indexOf("台番号"), iVal = head.indexOf("推定差枚");
  if (iDate < 0 || iMach < 0 || iVal < 0) throw new Error("想定外のヘッダです: " + lines[0]);
  var out = [];
  for (var i = 1; i < lines.length; i++) {
    var c = lines[i].split(",");
    var v = parseInt((c[iVal] || "").trim(), 10);
    if (isNaN(v)) continue;
    out.push({ d: (c[iDate] || "").trim(), m: (c[iMach] || "").trim(), v: v });
  }
  return out;
}

/* ---- 詳細CSV解析（一覧の通算 / 回収detailの通算） ----
 * どちらも「日付|台番号」をキーにしたマップを返す。値は表示用に
 * 文字列のまま持つ（確率はサイト側で整形済みの "1/260.3" 形式）。 */
function csvTable(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  var lines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ""; });
  if (lines.length < 2) return { head: [], rows: [] };
  return {
    head: lines[0].split(",").map(function (h) { return h.trim(); }),
    rows: lines.slice(1).map(function (l) { return l.split(","); })
  };
}

function detailFromRow(head, c, hasListCols) {
  function col(name) {
    var i = head.indexOf(name);
    return i < 0 ? "" : (c[i] || "").trim();
  }
  var o = {
    bb: col("BB"), rb: col("RB"), art: col("ART"),
    total: col("総回転数"),
    pbb: col("BB確率"), prb: col("RB確率"), pall: col("合成確率"),
    maxh: col("最大持玉")
  };
  return o;
}

function parseListCsv(text) {
  var t = csvTable(text);
  var iDate = t.head.indexOf("取得日"), iMach = t.head.indexOf("台番号");
  var out = {};
  if (iDate < 0 || iMach < 0) return out;
  t.rows.forEach(function (c) {
    var d = (c[iDate] || "").trim(), m = (c[iMach] || "").trim();
    if (d && m) out[d + "|" + m] = detailFromRow(t.head, c, true);
  });
  return out;
}

function parseDetailCsv(text) {
  var t = csvTable(text);
  var iDate = t.head.indexOf("取得日"), iMach = t.head.indexOf("台番号");
  var out = {};
  if (iDate < 0 || iMach < 0) return out;
  t.rows.forEach(function (c) {
    var d = (c[iDate] || "").trim(), m = (c[iMach] || "").trim();
    if (d && m) out[d + "|" + m] = detailFromRow(t.head, c, false);
  });
  return out;
}

/* 一覧と回収detailのマージ。共有項目（BB/RB/ART/総回転数/確率/最大持玉）は
 * 回収detail側を優先する（回収は検証済みの値で、2026-11-17 のような
 * ラベル不整合のある日でも回収側が正しいため）。v9.4 以降、一覧CSVの
 * 値もグラフ由来なので、両者が食い違うことは基本的に無い。
 * 状態・スタート・前日最終スタートは v2.3 で表示をやめた（v9.4 で取得廃止）。 */
function mergeDetails(listMap, detailMap) {
  var out = {};
  Object.keys(listMap || {}).forEach(function (k) { out[k] = listMap[k]; });
  Object.keys(detailMap || {}).forEach(function (k) {
    var d = detailMap[k], base = out[k] || {};
    ["bb", "rb", "art", "total", "pbb", "prb", "pall", "maxh"].forEach(function (f) {
      if (d[f] !== "" && d[f] != null) base[f] = d[f];
    });
    out[k] = base;
  });
  return out;
}

/* ---- 推移系列CSV解析: 取得日,台番号,推移（"0.0:0;16.2:-350;..."） ---- */
function parseSeriesCsv(text) {
  var t = csvTable(text);
  var iDate = t.head.indexOf("取得日"), iMach = t.head.indexOf("台番号"), iSer = t.head.indexOf("推移");
  var out = {};
  if (iDate < 0 || iMach < 0 || iSer < 0) return out;
  t.rows.forEach(function (c) {
    var d = (c[iDate] || "").trim(), m = (c[iMach] || "").trim(), s = (c[iSer] || "").trim();
    if (d && m && s) out[d + "|" + m] = s;
  });
  return out;
}

/* 機種全体の日別合計: 日付ごとに全台の差枚を合計する（友達の要望①）。
 * 返り値は日付の新しい順。 */
function modelDailyTotals(rows) {
  var by = {};
  rows.forEach(function (r) {
    var g = by[r.d] || (by[r.d] = { d: r.d, sum: 0, count: 0 });
    g.sum += r.v; g.count += 1;
  });
  return Object.keys(by).map(function (k) { return by[k]; })
    .sort(function (a, b) { return a.d < b.d ? 1 : -1; });
}

/* 推移系列の文字列から再描画用 SVG の幾何情報を作る（340x176 の箱）。 */
function buildGraphGeom(seriesStr) {
  var pts = String(seriesStr).split(";").map(function (p) {
    var kv = p.split(":");
    return [parseFloat(kv[0]), parseInt(kv[1], 10)];
  }).filter(function (p) { return !isNaN(p[0]) && !isNaN(p[1]); });
  if (pts.length < 2) return null;
  var vals = pts.map(function (p) { return p[1]; });
  var minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals);
  var vmax = Math.max(0, maxV), vmin = Math.min(0, minV);
  var range = (vmax - vmin) || 1;
  vmax += range * 0.1; vmin -= range * 0.1;
  var W = 340, H = 176, PL = 6, PR = 6, PT = 12, PB = 16;
  function X(x) { return PL + x / 100 * (W - PL - PR); }
  function Y(v) { return PT + (vmax - v) / (vmax - vmin) * (H - PT - PB); }
  var minPt = pts[vals.indexOf(minV)];
  var lastPt = pts[pts.length - 1];
  return {
    points: pts.map(function (p) { return X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1); }).join(" "),
    zeroY: (vmin < 0 && vmax > 0) ? Y(0) : null,
    minV: minV, maxV: maxV, finalV: lastPt[1],
    minXY: [X(minPt[0]), Y(minPt[1])],
    endXY: [X(lastPt[0]), Y(lastPt[1])],
    W: W, H: H
  };
}

function graphSvgHtml(g) {
  var h = '<svg viewBox="0 0 ' + g.W + ' ' + g.H + '" style="width:100%;height:auto;display:block;' +
    'background:#10151d;border-radius:8px;margin-bottom:10px">';
  if (g.zeroY !== null) {
    h += '<line x1="6" y1="' + g.zeroY.toFixed(1) + '" x2="' + (g.W - 6) + '" y2="' + g.zeroY.toFixed(1) +
      '" stroke="#ff5c5c" stroke-width="1" stroke-dasharray="4 3"/>' +
      '<text x="8" y="' + (g.zeroY - 4).toFixed(1) + '" font-size="9" fill="#ff5c5c">0</text>';
  }
  h += '<polyline points="' + g.points + '" fill="none" stroke="#4da3ff" stroke-width="2" stroke-linejoin="round"/>';
  h += '<circle cx="' + g.minXY[0].toFixed(1) + '" cy="' + g.minXY[1].toFixed(1) + '" r="3" fill="#4da3ff"/>' +
    '<text x="' + Math.max(6, g.minXY[0] - 14).toFixed(1) + '" y="' + Math.min(g.H - 3, g.minXY[1] + 13).toFixed(1) +
    '" font-size="9" fill="#9fb0c3">底 ' + fmt(g.minV) + '</text>';
  h += '<circle cx="' + g.endXY[0].toFixed(1) + '" cy="' + g.endXY[1].toFixed(1) + '" r="3.5" fill="#4da3ff"/>' +
    '<text x="' + (g.endXY[0] - 44).toFixed(1) + '" y="' + Math.max(10, g.endXY[1] - 7).toFixed(1) +
    '" font-size="9" fill="#e8eef5">終 ' + fmt(g.finalV) + '</text>';
  return h + "</svg>";
}

/* ---- 差枚推移グラフ（v2.4） ----
 * 日別履歴用: rowsAsc（古い順の {d, v}）から、上段=累計ライン、
 * 下段=日次バーの2段グラフの幾何情報を作る。期間が長いと日次バーが
 * 潰れるため、件数で自動集計する（〜120件: 日次 / 〜900件: 7日 /
 * それ以上: 30日）。バーの値域と累計の値域は桁が違うので別スケール。 */
function buildTrendGeom(rowsAsc) {
  if (!rowsAsc || !rowsAsc.length) return null;
  var n = rowsAsc.length;
  var B = n <= 120 ? 1 : (n <= 900 ? 7 : 30);
  var buckets = [], cum = 0;
  for (var i = 0; i < n; i += B) {
    var part = rowsAsc.slice(i, i + B), s = 0;
    part.forEach(function (r) { s += r.v; });
    cum += s;
    buckets.push({ sum: s, cum: cum, startD: part[0].d, endD: part[part.length - 1].d });
  }
  var W = 340, H = 196, PL = 6, PR = 6;
  var lineTop = 14, lineH = 92, barTop = 122, barH = 52;
  var cums = buckets.map(function (b) { return b.cum; });
  var cMax = Math.max.apply(null, [0].concat(cums));
  var cMin = Math.min.apply(null, [0].concat(cums));
  var cRange = (cMax - cMin) || 1;
  var vMax = cMax + cRange * 0.08, vMin = cMin - cRange * 0.08;
  function YL(v) { return lineTop + (vMax - v) / (vMax - vMin) * lineH; }
  var maxAbs = Math.max.apply(null, buckets.map(function (b) { return Math.abs(b.sum); }).concat([1]));
  var barZero = barTop + barH / 2;
  function YB(v) { return barZero - v / maxAbs * (barH / 2 - 2); }
  var iw = W - PL - PR, slot = iw / buckets.length;
  buckets.forEach(function (b, i) {
    b.x = PL + i * slot;
    b.w = slot;
    b.cx = b.x + slot / 2;
    b.lineY = YL(b.cum);
    b.barY = YB(b.sum);
  });
  return {
    buckets: buckets, bucketDays: B, W: W, H: H,
    lineZeroY: YL(0), barZeroY: barZero, barTop: barTop,
    cumMax: cMax, cumMin: cMin, maxAbs: maxAbs,
    points: buckets.map(function (b) { return b.cx.toFixed(1) + "," + b.lineY.toFixed(1); }).join(" ")
  };
}

function trendSvgHtml(g) {
  var h = '<svg viewBox="0 0 ' + g.W + ' ' + g.H + '" style="width:100%;height:auto;display:block;' +
    'background:#10151d;border-radius:8px;margin-bottom:6px">';
  // 累計ライン（上段）
  h += '<line x1="6" y1="' + g.lineZeroY.toFixed(1) + '" x2="' + (g.W - 6) + '" y2="' + g.lineZeroY.toFixed(1) +
    '" stroke="#ff5c5c" stroke-width="1" stroke-dasharray="4 3"/>' +
    '<text x="8" y="' + (g.lineZeroY - 4).toFixed(1) + '" font-size="9" fill="#ff5c5c">0</text>';
  h += '<polyline points="' + g.points + '" fill="none" stroke="#4da3ff" stroke-width="2" stroke-linejoin="round"/>';
  var last = g.buckets[g.buckets.length - 1];
  h += '<circle cx="' + last.cx.toFixed(1) + '" cy="' + last.lineY.toFixed(1) + '" r="3.5" fill="#4da3ff"/>';
  h += '<text x="' + (g.W - 8) + '" y="11" font-size="9" text-anchor="end" fill="#9fb0c3">累計 最高 ' + fmt(g.cumMax) + '</text>';
  h += '<text x="' + (g.W - 8) + '" y="' + (g.barTop - 4) + '" font-size="9" text-anchor="end" fill="#9fb0c3">最低 ' + fmt(g.cumMin) + '</text>';
  // 日次バー（下段）
  h += '<line x1="6" y1="' + g.barZeroY.toFixed(1) + '" x2="' + (g.W - 6) + '" y2="' + g.barZeroY.toFixed(1) +
    '" stroke="#5a6a7d" stroke-width="1" stroke-dasharray="4 3"/>';
  g.buckets.forEach(function (b) {
    var y1 = Math.min(b.barY, g.barZeroY), hh = Math.max(Math.abs(b.barY - g.barZeroY), 1);
    var bw = Math.max(b.w * 0.64, 1);
    h += '<rect x="' + (b.cx - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) +
      '" height="' + hh.toFixed(1) + '" fill="' + (b.sum >= 0 ? "#e0655f" : "#5b8dd9") + '" opacity="0.8"/>';
  });
  // 日付ラベル
  h += '<text x="6" y="' + (g.H - 2) + '" font-size="9" fill="#9fb0c3">' + g.buckets[0].startD + '</text>';
  h += '<text x="' + (g.W - 6) + '" y="' + (g.H - 2) + '" font-size="9" text-anchor="end" fill="#9fb0c3">' + last.endD + '</text>';
  // タップ判定（列全体の透明レイヤ。その区間の最終日を開く）
  g.buckets.forEach(function (b) {
    h += '<rect class="trendhit" data-d="' + b.endD + '" x="' + b.x.toFixed(1) + '" y="0" width="' + b.w.toFixed(1) +
      '" height="' + (g.H - 14) + '" fill="transparent"/>';
  });
  return h + "</svg>";
}

/* ---- GitHub連携: Contents APIで1ファイルをテキストで読む（base64） ---- */
function fetchRepoText(token, path) {
  return fetch(REPO_CONTENTS + path, {
    headers: {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    }
  }).then(function (res) {
    if (res.status === 401) throw new Error("トークンが違うか期限切れです（401）");
    if (res.status === 404) throw new Error("ファイルが見つかりません（404）: " + path);
    if (!res.ok) throw new Error("GitHub APIエラー: HTTP " + res.status);
    return res.json();
  }).then(function (json) {
    var b64 = (json.content || "").replace(/\s/g, "");
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  });
}

/* machines.txt → 各機種の通算CSVを順に読む。1機種でも読めれば一覧は出す。 */
function loadAll(token) {
  setTokenStatus("machines.txt を読み込み中…");
  return fetchRepoText(token, "machines.txt").then(function (text) {
    var machines = parseMachinesTxt(text);
    if (!machines.length) throw new Error("machines.txt に機種がありません");
    state.machines = machines;
    state.data = {};
    state.details = {};
    state.series = {};
    var chain = Promise.resolve();
    var failed = [];
    machines.forEach(function (mc) {
      chain = chain.then(function () {
        return fetchRepoText(token, mc.id + "_sabai_all.csv").then(function (csv) {
          state.data[mc.id] = parseSabaiCsv(csv);
        }).catch(function (err) {
          failed.push(mc.id + ": " + err.message);
          state.data[mc.id] = [];
        }).then(function () {
          // 詳細用の一覧CSVと回収detailは任意（無ければ詳細が一部空になるだけ）
          var listMap = null, detailMap = null;
          return fetchRepoText(token, mc.id + "_all.csv").then(function (csv) {
            listMap = parseListCsv(csv);
          }).catch(function () {}).then(function () {
            return fetchRepoText(token, mc.id + "_detail_all.csv").then(function (csv) {
              detailMap = parseDetailCsv(csv);
            }).catch(function () {});
          }).then(function () {
            state.details[mc.id] = mergeDetails(listMap, detailMap);
          }).then(function () {
            // 推移系列は任意（無い機種・無い日はグラフ無しになるだけ）
            return fetchRepoText(token, mc.id + "_series_all.csv").then(function (csv) {
              state.series[mc.id] = parseSeriesCsv(csv);
            }).catch(function () { state.series[mc.id] = {}; });
          });
        });
      });
    });
    return chain.then(function () {
      state.token = token;
      try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {}
      var totalRows = Object.keys(state.data).reduce(function (s, k) {
        return s + state.data[k].length;
      }, 0);
      if (!totalRows) throw new Error("どの機種のCSVも読めませんでした");
      var msg = "取得しました（" + machines.length + "機種・" + totalRows + "行）";
      if (failed.length) msg += " ※読めなかった機種: " + failed.join(" / ");
      setTokenStatus(msg);
      showScreen("list");
      renderList();
    });
  }).catch(function (err) {
    setTokenStatus("読み込み失敗: " + err.message);
    showScreen("token");
  });
}

function setTokenStatus(msg) { var el = $("tokenStatus"); if (el) el.textContent = msg; }

/* ---- 集計 ---- */
function currentRows() {
  return state.data[state.currentId] || [];
}

function filteredRows(rows) {
  var latest = state.latestDate;
  var from = null, to = latest;
  if (state.period === "today") from = latest;
  else if (state.period === "yesterday") { from = addDays(latest, -1); to = from; }
  else if (state.period === "7d") from = addDays(latest, -6);
  else if (state.period === "14d") from = addDays(latest, -13);
  else if (state.period === "30d") from = addDays(latest, -29);
  else if (state.period === "custom") {
    from = $("fromDate").value || null;
    to = $("toDate").value || latest;
  }
  else if (state.period === "preset" && state.preset) {
    from = state.preset.from; to = state.preset.to;
  }
  var digits = Object.keys(state.digits);
  return rows.filter(function (r) {
    if (from && r.d < from) return false;
    if (to && r.d > to) return false;
    if (digits.length && digits.indexOf(String(dayOf(r.d) % 10)) < 0) return false;
    return true;
  });
}

/* 期間合計: 合計・日数・プラス日数に加え、期間内最大単日も持つ。
 * 最大単日が併記してあると「合計は凹んでるが途中で+4,000出した台」が一目で分かる。 */
function totals(rows) {
  var by = {};
  rows.forEach(function (r) {
    var g = by[r.m] || (by[r.m] = { m: r.m, sum: 0, days: 0, plus: 0, maxDay: -Infinity });
    g.sum += r.v; g.days += 1; if (r.v > 0) g.plus += 1;
    if (r.v > g.maxDay) g.maxDay = r.v;
  });
  return Object.keys(by).map(function (k) { return by[k]; });
}

function sortTotals(list, dir) {
  var d = dir || state.sortDir;
  return list.sort(function (a, b) {
    return d === "asc" ? a.sum - b.sum : b.sum - a.sum;
  });
}
function sortSingles(rows, dir) {
  var d = dir || state.sortDir;
  return rows.slice().sort(function (a, b) {
    return d === "asc" ? a.v - b.v : b.v - a.v;
  });
}

/* 機種カード用の1日サマリ: その日のNo.1台と機種合計 */
function summarizeDay(rows, dateStr) {
  var day = rows.filter(function (r) { return r.d === dateStr; });
  if (!day.length) return null;
  var top = day.slice().sort(function (a, b) { return b.v - a.v; })[0];
  var sum = day.reduce(function (s, r) { return s + r.v; }, 0);
  return { date: dateStr, count: day.length, top: top, sum: sum };
}

/* 横断No.1: 全機種の最新日の中で一番出た(機種, 台, 日) */
function crossNo1(machines, data) {
  var ms = machines || state.machines, dt = data || state.data;
  var best = null;
  ms.forEach(function (mc) {
    var rows = dt[mc.id] || [];
    if (!rows.length) return;
    var latest = rows.reduce(function (max, r) { return r.d > max ? r.d : max; }, rows[0].d);
    rows.forEach(function (r) {
      if (r.d !== latest) return;
      if (!best || r.v > best.v) best = { machine: mc, m: r.m, v: r.v, d: r.d };
    });
  });
  return best;
}

/* ---- 画面切替 ---- */
function showScreen(name) {
  state.screen = name;
  ["token", "list", "machine", "day"].forEach(function (s) {
    var el = $("screen-" + s);
    if (el) el.style.display = (s === name) ? "" : "none";
  });
  window.scrollTo(0, 0);
}

/* ---- 機種一覧の描画 ---- */
function renderList() {
  var banner = $("crossBanner"), list = $("machineList");
  var best = crossNo1();
  if (best) {
    banner.innerHTML = '<div class="muted">全機種・最新日のNo.1</div>' +
      '<div class="hero-num"><span class="' + (best.v >= 0 ? "pos" : "neg") + '">' + fmt(best.v) +
      '<span class="unit">枚</span></span></div>' +
      '<div class="muted">' + esc(best.machine.name) + ' ' + best.m + '番・' + best.d + '</div>';
  } else {
    banner.innerHTML = '<div class="muted">データがありません。</div>';
  }
  var html = "";
  state.machines.forEach(function (mc) {
    var rows = state.data[mc.id] || [];
    if (!rows.length) {
      html += '<div class="machine-card"><strong>' + esc(mc.name) + '</strong>' +
        '<div class="muted">データがありません。</div></div>';
      return;
    }
    var latest = rows.reduce(function (max, r) { return r.d > max ? r.d : max; }, rows[0].d);
    var s = summarizeDay(rows, latest);
    html += '<div class="machine-card" data-id="' + esc(mc.id) + '">' +
      '<div class="mc-head"><strong>' + esc(mc.name) + '</strong>' +
      '<span class="muted">' + latest + '</span></div>' +
      '<div>その日のNo.1：<strong>' + s.top.m + '番 ' +
      '<span class="' + (s.top.v >= 0 ? "pos" : "neg") + '">' + fmt(s.top.v) + '枚</span></strong></div>' +
      '<div class="muted">機種合計 ' + fmt(s.sum) + '枚（' + s.count + '台分）・タップで詳細へ</div>' +
      '</div>';
  });
  list.innerHTML = html;
  list.querySelectorAll(".machine-card[data-id]").forEach(function (card) {
    card.addEventListener("click", function () { openMachine(card.getAttribute("data-id")); });
  });
  $("listInfo").textContent = state.machines.length + "機種・machines.txt の順番で表示";
}

function openMachine(id) {
  state.currentId = id;
  state.detailMachine = null;
  var rows = currentRows();
  state.latestDate = rows.length
    ? rows.reduce(function (max, r) { return r.d > max ? r.d : max; }, rows[0].d)
    : null;
  renderMachineTabs();
  showScreen("machine");
  renderMachine();
}

function renderMachineTabs() {
  var tabs = $("machineTabs");
  tabs.innerHTML = "";
  state.machines.forEach(function (mc) {
    var b = document.createElement("button");
    b.className = "seg" + (mc.id === state.currentId ? " on" : "");
    b.textContent = mc.name;
    b.addEventListener("click", function () { openMachine(mc.id); });
    tabs.appendChild(b);
  });
  var cur = state.machines.filter(function (mc) { return mc.id === state.currentId; })[0];
  $("machineTitle").textContent = cur ? cur.name : "";
}

/* ---- 機種ページの描画 ---- */
function renderMachine() {
  var rows = filteredRows(currentRows());
  var hero = $("hero"), heroSub = $("heroSub");
  var list = $("list"), title = $("listTitle");
  $("backBtn").style.display = state.detailMachine ? "" : "none";
  $("sortBtn").textContent = state.sortDir === "desc" ? "出てる順 ▼" : "出てない順 ▲";
  var pz = $("plusZeroChip");
  pz.style.display = state.mode === "total" ? "" : "none";
  pz.classList.toggle("on", state.plusZeroOnly);

  if (state.detailMachine) {
    var mine = rows.filter(function (r) { return r.m === state.detailMachine; })
      .sort(function (a, b) { return a.d < b.d ? 1 : -1; });
    var sum = mine.reduce(function (s, r) { return s + r.v; }, 0);
    hero.innerHTML = '<span class="' + (sum >= 0 ? "pos" : "neg") + '">' + fmt(sum) +
      '<span class="unit">枚</span></span>';
    heroSub.textContent = state.detailMachine + "番・この期間の合計（" + mine.length + "日分）";
    title.textContent = state.detailMachine + "番の日別履歴";
    if (!mine.length) { list.innerHTML = '<p class="muted">この期間のデータがありません。</p>'; return; }
    var asc = mine.slice().sort(function (a, b) { return a.d < b.d ? -1 : 1; });
    var tg = buildTrendGeom(asc);
    var chart = "";
    if (tg) {
      chart = trendSvgHtml(tg) +
        '<p class="muted">上：累計の推移／下：' + (tg.bucketDays === 1 ? "その日の差枚" : tg.bucketDays + "日ごとの合計") +
        '。グラフをタップすると' + (tg.bucketDays === 1 ? "その日" : "その区間の最終日") + 'の詳細を表示します。</p>';
    }
    var html = chart + '<table><tr><th>日付</th><th class="num">差枚</th></tr>';
    mine.forEach(function (r) {
      var dig = dayOf(r.d) % 10;
      var tag = (dig === 1 || dig === 5 || dig === 6) ? '（' + dig + 'のつく日）' : "";
      html += '<tr class="tap tapday" data-m="' + r.m + '" data-d="' + r.d + '"><td>' + r.d + tag + '</td>' +
        '<td class="num ' + (r.v >= 0 ? "pos" : "neg") + '">' + fmt(r.v) + '</td></tr>';
    });
    list.innerHTML = html + "</table><p class='muted'>行をタップするとその日の詳細を表示します。</p>";
    list.querySelectorAll("tr.tapday").forEach(function (tr) {
      tr.addEventListener("click", function () {
        openDay(tr.getAttribute("data-m"), tr.getAttribute("data-d"));
      });
    });
    list.querySelectorAll(".trendhit").forEach(function (rc) {
      rc.addEventListener("click", function () {
        openDay(state.detailMachine, rc.getAttribute("data-d"));
      });
    });
    return;
  }

  if (!rows.length) {
    hero.textContent = "—";
    heroSub.textContent = "この条件のデータがありません。";
    list.innerHTML = '<p class="muted">期間・末尾の条件を変えてみてください。</p>';
    return;
  }

  if (state.mode === "model") {
    var byDay = modelDailyTotals(rows);
    var grand = byDay.reduce(function (s, x) { return s + x.sum; }, 0);
    var plusD = byDay.filter(function (x) { return x.sum > 0; }).length;
    hero.innerHTML = '<span class="' + (grand >= 0 ? "pos" : "neg") + '">' + fmt(grand) +
      '<span class="unit">枚</span></span>';
    heroSub.textContent = "機種全体・" + byDay.length + "日分（プラス " + plusD +
      "日・平均 " + fmt(Math.round(grand / byDay.length)) + "枚/日）";
    title.textContent = "機種全体（日別合計）";
    var hm = '<table><tr><th>日付</th><th class="num">機種合計</th><th class="num">台数</th></tr>';
    byDay.forEach(function (x) {
      hm += '<tr><td>' + x.d + '</td>' +
        '<td class="num ' + (x.sum >= 0 ? "pos" : "neg") + '">' + fmt(x.sum) + '</td>' +
        '<td class="num">' + x.count + '</td></tr>';
    });
    list.innerHTML = hm + "</table><p class='muted'>その機種の全台の差枚合計です（店がその機種でどれだけ出しているか）。</p>";
  } else if (state.mode === "total") {
    var t = sortTotals(totals(rows));
    if (state.plusZeroOnly) t = t.filter(function (g) { return g.plus === 0; });
    if (!t.length) {
      hero.textContent = "—";
      heroSub.textContent = "プラス日ゼロの台がこの期間にありません。";
      list.innerHTML = '<p class="muted">絞り込みを外すか期間を変えてみてください。</p>';
      return;
    }
    var top = t[0];
    hero.innerHTML = '<span class="' + (top.sum >= 0 ? "pos" : "neg") + '">' + fmt(top.sum) +
      '<span class="unit">枚</span></span>';
    heroSub.textContent = top.m + "番が期間No.1（" + top.days + "日分・平均 " +
      fmt(Math.round(top.sum / top.days)) + "枚/日・プラス " + top.plus + "日）";
    title.textContent = "期間合計（全台）";
    var h = '<table><tr><th>#</th><th>台</th><th class="num">合計</th>' +
      '<th class="num">平均/日</th><th class="num">プラス日</th><th class="num">最大単日</th></tr>';
    t.forEach(function (g, i) {
      h += '<tr class="tap' + (i === 0 ? " rank1" : "") + '" data-m="' + g.m + '">' +
        '<td>' + (i + 1) + '</td><td>' + g.m + '番' +
        (g.plus === 0 ? ' <span class="pill">プラスなし</span>' : "") + '</td>' +
        '<td class="num ' + (g.sum >= 0 ? "pos" : "neg") + '">' + fmt(g.sum) + '</td>' +
        '<td class="num">' + fmt(Math.round(g.sum / g.days)) + '</td>' +
        '<td class="num">' + g.plus + '/' + g.days + '<br><span class="muted">' +
          (g.days ? Math.round(g.plus / g.days * 100) : 0) + '%</span></td>' +
        '<td class="num ' + (g.maxDay >= 0 ? "pos" : "neg") + '">' + fmt(g.maxDay) + '</td></tr>';
    });
    list.innerHTML = h + "</table><p class='muted'>行をタップするとその台の日別履歴を表示します。</p>";
  } else {
    var allS = sortSingles(rows);
    var s = allS.slice(0, 100); // 単日記録は全期間だと際限なく長くなるため上限100件
    var top1 = s[0];
    hero.innerHTML = '<span class="' + (top1.v >= 0 ? "pos" : "neg") + '">' + fmt(top1.v) +
      '<span class="unit">枚</span></span>';
    heroSub.textContent = top1.m + "番・" + top1.d + "の単日記録が期間No.1";
    title.textContent = "単日記録（全台）";
    var h2 = '<table><tr><th>#</th><th>台</th><th>日付</th><th class="num">差枚</th></tr>';
    s.forEach(function (r, i) {
      h2 += '<tr class="tap' + (i === 0 ? " rank1" : "") + '" data-m="' + r.m + '" data-d="' + r.d + '">' +
        '<td>' + (i + 1) + '</td><td>' + r.m + '番</td><td>' + r.d + '</td>' +
        '<td class="num ' + (r.v >= 0 ? "pos" : "neg") + '">' + fmt(r.v) + '</td></tr>';
    });
    list.innerHTML = h2 + "</table>" +
      (allS.length > 100 ? "<p class='muted'>全" + allS.length + "件中100件を表示しています。</p>" : "") +
      "<p class='muted'>行をタップするとその日の詳細を表示します。</p>";
  }

  list.querySelectorAll("tr.tap").forEach(function (tr) {
    tr.addEventListener("click", function () {
      var d = tr.getAttribute("data-d");
      if (d) { openDay(tr.getAttribute("data-m"), d); return; }
      state.detailMachine = tr.getAttribute("data-m");
      renderMachine();
    });
  });
}

/* ---- 日別詳細 ---- */
function openDay(m, d) {
  state.dayDetail = { m: m, d: d };
  renderDay();
  showScreen("day");
}

function renderDay() {
  var dd = state.dayDetail;
  if (!dd) return;
  var mc = state.machines.filter(function (x) { return x.id === state.currentId; })[0];
  $("dayTitle").textContent = dd.m + "番・" + dd.d;
  $("daySub").textContent = mc ? mc.name : "";
  var row = currentRows().filter(function (r) { return r.m === dd.m && r.d === dd.d; })[0];
  var det = (state.details[state.currentId] || {})[dd.d + "|" + dd.m] || null;
  var ser = (state.series[state.currentId] || {})[dd.d + "|" + dd.m] || null;
  var gh = "";
  if (ser) { var gg = buildGraphGeom(ser); if (gg) gh = graphSvgHtml(gg); }
  function line(label, val, cls) {
    return '<tr><th style="width:40%">' + label + '</th>' +
      '<td class="num ' + (cls || "") + '">' + (val === "" || val == null ? "—" : esc(val)) + '</td></tr>';
  }
  var h = "<table>";
  if (row) h += line("差枚", fmt(row.v), row.v >= 0 ? "pos" : "neg");
  if (det) {
    h += line("BB", det.bb);
    h += line("RB", det.rb);
    h += line("ART", det.art);
    h += line("総回転数", det.total);
    h += line("BB確率", det.pbb);
    h += line("RB確率", det.prb);
    h += line("合成確率", det.pall);
    h += line("最大持玉", det.maxh);
  }
  h += "</table>";
  if (!det) h += '<p class="muted">この日のBB/RB等のデータはありません（差枚のみ）。</p>';
  $("dayBody").innerHTML = gh + h;
}

/* ---- お気に入り期間（v2.5）: よく使う任意の範囲を1つ保存し、
 * 期間ボタンに「★ MM/DD〜MM/DD」として並べる。保存先は localStorage。 ---- */
function presetLabel(p) {
  return "★ " + p.from.slice(5).replace("-", "/") + "〜" + p.to.slice(5).replace("-", "/");
}
function loadPreset() {
  try {
    var raw = localStorage.getItem(PRESET_KEY);
    if (!raw) return null;
    var p = JSON.parse(raw);
    if (p && /^\d{4}-\d{2}-\d{2}$/.test(p.from) && /^\d{4}-\d{2}-\d{2}$/.test(p.to) && p.from <= p.to) return p;
  } catch (e) {}
  return null;
}
function selectPeriod(btn) {
  state.period = btn.getAttribute("data-period");
  state.detailMachine = null;
  $("periodRow").querySelectorAll("[data-period]").forEach(function (x) {
    x.classList.toggle("on", x === btn);
  });
  $("customRow").style.display = state.period === "custom" ? "" : "none";
  renderMachine();
}
function renderPresetBtn() {
  var old = $("presetBtn");
  if (old) old.remove();
  if (!state.preset) return;
  var b = document.createElement("button");
  b.className = "seg"; b.id = "presetBtn";
  b.setAttribute("data-period", "preset");
  b.textContent = presetLabel(state.preset);
  if (state.period === "preset") b.classList.add("on");
  b.addEventListener("click", function () { selectPeriod(b); });
  $("periodRow").appendChild(b);
}

function refreshMachineDate() {
  var rows = currentRows();
  state.latestDate = rows.length
    ? rows.reduce(function (max, r) { return r.d > max ? r.d : max; }, rows[0].d)
    : null;
}

/* ---- UI配線（ブラウザでのみ実行。nodeの検証時は走らせない） ---- */
function init() {
  // 末尾チップ 0〜9
  var dr = $("digitRow");
  for (var d = 0; d <= 9; d++) {
    var b = document.createElement("button");
    b.className = "chip"; b.textContent = d; b.setAttribute("data-digit", String(d));
    b.addEventListener("click", function () {
      var k = this.getAttribute("data-digit");
      if (state.digits[k]) { delete state.digits[k]; this.classList.remove("on"); }
      else { state.digits[k] = true; this.classList.add("on"); }
      state.detailMachine = null;
      renderMachine();
    });
    dr.appendChild(b);
  }

  $("periodRow").querySelectorAll("[data-period]").forEach(function (btn) {
    btn.addEventListener("click", function () { selectPeriod(btn); });
  });

  // お気に入り期間（v2.5）: 任意の開始日・終了日を保存して ★ ボタン化
  $("savePresetBtn").addEventListener("click", function () {
    var from = $("fromDate").value, to = $("toDate").value;
    if (!from || !to || from > to) {
      $("presetMsg").textContent = "開始日と終了日を両方入れてください（開始日≦終了日）。";
      return;
    }
    state.preset = { from: from, to: to };
    try { localStorage.setItem(PRESET_KEY, JSON.stringify(state.preset)); } catch (e) {}
    $("presetMsg").textContent = "お気に入りに保存しました。期間ボタンに ★ が並びます。";
    renderPresetBtn();
  });
  $("clearPresetBtn").addEventListener("click", function () {
    state.preset = null;
    try { localStorage.removeItem(PRESET_KEY); } catch (e) {}
    if (state.period === "preset") {
      state.period = "all";
      $("periodRow").querySelectorAll("[data-period]").forEach(function (x) {
        x.classList.toggle("on", x.getAttribute("data-period") === "all");
      });
    }
    $("presetMsg").textContent = "お気に入りを消しました。";
    renderPresetBtn();
    renderMachine();
  });
  state.preset = loadPreset();
  renderPresetBtn();

  document.querySelectorAll("[data-mode]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.mode = btn.getAttribute("data-mode");
      state.detailMachine = null;
      document.querySelectorAll("[data-mode]").forEach(function (x) {
        x.classList.toggle("on", x === btn);
      });
      renderMachine();
    });
  });

  $("fromDate").addEventListener("change", renderMachine);
  $("toDate").addEventListener("change", renderMachine);
  $("backBtn").addEventListener("click", function () { state.detailMachine = null; renderMachine(); });
  $("dayBackBtn").addEventListener("click", function () { showScreen("machine"); });
  $("toListBtn").addEventListener("click", function () { showScreen("list"); renderList(); });
  $("sortBtn").addEventListener("click", function () {
    state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
    state.detailMachine = null;
    renderMachine();
  });
  $("plusZeroChip").addEventListener("click", function () {
    state.plusZeroOnly = !state.plusZeroOnly;
    state.detailMachine = null;
    renderMachine();
  });

  $("loadBtn").addEventListener("click", function () {
    var t = $("tokenInput").value.trim();
    if (!t) { setTokenStatus("トークンを貼ってください。"); return; }
    loadAll(t);
  });
  $("changeTokenBtn").addEventListener("click", function () { showScreen("token"); });

  // 保存済みトークンがあれば自動で読み込み、一覧へ（無ければトークン画面のまま）
  var saved = null;
  try { saved = localStorage.getItem(TOKEN_KEY); } catch (e) {}
  showScreen("token");
  if (saved) { $("tokenInput").value = saved; loadAll(saved); }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
}

if (typeof document !== "undefined") init();

/* テスト用に主要関数を露出（ブラウザ外のnode検証で使う） */
if (typeof module !== "undefined") {
  module.exports = {
    parseSabaiCsv: parseSabaiCsv,
    parseMachinesTxt: parseMachinesTxt,
    parseListCsv: parseListCsv,
    parseDetailCsv: parseDetailCsv,
    mergeDetails: mergeDetails,
    parseSeriesCsv: parseSeriesCsv,
    modelDailyTotals: modelDailyTotals,
    buildGraphGeom: buildGraphGeom,
    buildTrendGeom: buildTrendGeom,
    trendSvgHtml: trendSvgHtml,
    totals: totals,
    summarizeDay: summarizeDay,
    sortTotals: sortTotals,
    sortSingles: sortSingles,
    crossNo1: crossNo1,
    presetLabel: presetLabel,
    loadPreset: loadPreset
  };
}
