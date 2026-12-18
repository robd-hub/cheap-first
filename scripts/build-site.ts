/**
 * Builds the public results page (out/index.html) from data/results.json.
 * No API keys are needed: the page is plain HTML built from saved results.
 */
import fs from "node:fs";
import { STATS_JSON_URL, STATS_PAGE_URL } from "../src/liveStats";
import { loadPublicReport, publicResultsHtml } from "../src/publicReport";
import { HIT_URL, visitSnippet } from "../src/visits";

interface Side {
  answer: string;
  score: number;
  reason: string;
  costUsd: number;
}
interface Row {
  category: string;
  id: string;
  prompt: string;
  answeredBy: "cheap" | "premium";
  cheap: Side;
  checkCostUsd: number;
  cheapFirst: Side;
  premium: Side;
}
interface Results {
  ranAt: string;
  passMark: number;
  models: Record<"cheap" | "checker" | "premium", { label: string; inputPerM: number; outputPerM: number }>;
  rows: Row[];
}

interface CheckerTest {
  checker: string;
  rows: { prompt: string; wrongAnswer: string; score: number; reason: string; caught: boolean }[];
}

const REPO = "https://github.com/robd-hub/cheap-first";
/** Agent Parrot, the agent directory we lead with. Change this one line once agentparrot.ai is live. */
const PARROT_URL = "https://agentparrot.app";
/**
 * Where the live "try it" box sends questions. Same-origin on Vercel.
 * GitHub Pages sets ASK_URL to https://cheap-first.vercel.app/api/ask
 * (the production alias, not a project-specific vercel.app host).
 */
const ASK_URL = process.env.ASK_URL || "/api/ask";
/** GitHub Pages is a different origin, so it links at the production Vercel pages. The Vercel build uses its own /stats. */
const ON_PAGES = Boolean(process.env.ASK_URL);
const statsPage = ON_PAGES ? STATS_PAGE_URL : "/stats";
const statsJson = ON_PAGES ? STATS_JSON_URL : "/api/stats?format=json";
/** A Stripe Payment Link for prepaid keys. The card option only shows when it's set. */
const CARD_LINK = process.env.CF_CARD_LINK || "";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const usd = (n: number) => (n >= 0.01 ? `$${n.toFixed(2)}` : n >= 0.0001 ? `$${n.toFixed(4)}` : `$${n.toFixed(6)}`);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function page(r: Results | null, ct: CheckerTest | null): string {
  const rows = r?.rows ?? [];
  const n = rows.length;
  const cfCost = rows.reduce((a, x) => a + x.cheapFirst.costUsd, 0);
  const prCost = rows.reduce((a, x) => a + x.premium.costUsd, 0);
  const saved = prCost > 0 ? (1 - cfCost / prCost) * 100 : 0;
  const byCheap = rows.filter((x) => x.answeredBy === "cheap").length;
  const cfQ = avg(rows.map((x) => x.cheapFirst.score));
  const prQ = avg(rows.map((x) => x.premium.score));
  const savedOn = (xs: Row[]) => {
    const p = xs.reduce((a, x) => a + x.premium.costUsd, 0);
    return p > 0 ? (1 - xs.reduce((a, x) => a + x.cheapFirst.costUsd, 0) / p) * 100 : 0;
  };
  const stress = rows.filter((x) => x.category === "stress test");
  const everyday = rows.filter((x) => x.category !== "stress test");
  const split = stress.length && everyday.length
    ? `<div class="lbl split">${savedOn(everyday).toFixed(0)}% on ${everyday.length} everyday questions, ${savedOn(stress).toFixed(0)}% on ${stress.length} stress tests</div>`
    : "";
  const per1000 = (c: number) => (n ? (c / n) * 1000 : 0);

  const tiles = n
    ? `
    <div class="tiles">
      <div class="tile accent"><div class="big">${saved.toFixed(0)}%</div><div class="lbl">cheaper than sending everything to ${esc(r!.models.premium.label.replace("SERV · ", ""))}</div>${split}</div>
      <div class="tile"><div class="big">${byCheap}/${n}</div><div class="lbl">questions answered by Dolphin alone</div></div>
      <div class="tile"><div class="big">${cfQ.toFixed(0)} <span class="vs">vs ${prQ.toFixed(0)}</span></div><div class="lbl">average quality score, Cheap First vs premium only (0 to 100)</div></div>
      <div class="tile"><div class="big">${usd(per1000(cfCost))} <span class="vs">vs ${usd(per1000(prCost))}</span></div><div class="lbl">cost per 1,000 questions at these rates</div></div>
    </div>`
    : `<p class="empty">No benchmark results yet.</p>`;

  const table = rows
    .map((x) => {
      const badge = x.answeredBy === "cheap" ? `<span class="pill cheap">DOLPHIN</span>` : `<span class="pill prem">ESCALATED</span>`;
      return `
      <details class="row" data-cat="${esc(x.category)}" data-by="${x.answeredBy}" data-text="${esc((x.prompt + " " + x.category).toLowerCase())}">
        <summary>
          <span class="cat">${esc(x.category)}</span>
          <span class="q">${esc(x.prompt)}</span>
          ${badge}
          <span class="num">${x.cheapFirst.score}</span>
          <span class="num cost">${usd(x.cheapFirst.costUsd)}</span>
          <span class="num cost muted">${usd(x.premium.costUsd)}</span>
        </summary>
        <div class="detail">
          <div><h4>Dolphin's answer <small>check ${x.cheap.score}/100 · ${usd(x.cheap.costUsd)}</small></h4><pre>${esc(x.cheap.answer)}</pre><p class="why">${esc(x.cheap.reason)}</p></div>
          <div><h4>Premium answer <small>check ${x.premium.score}/100 · ${usd(x.premium.costUsd)}</small></h4><pre>${esc(x.premium.answer)}</pre><p class="why">${esc(x.premium.reason)}</p></div>
        </div>
      </details>`;
    })
    .join("");

  const escalated = rows.filter((x) => x.answeredBy === "premium");
  const escalations = escalated.length
    ? `
<h2>Questions that were escalated</h2>
<p class="sub">The checker scored Dolphin's answer below ${r!.passMark} on ${escalated.length === 1 ? "this question" : `these ${escalated.length} questions`}, so Cheap First paid for the premium model instead. This is the safety net at work. The checker can also be wrong, so read both answers.</p>
${escalated
  .map(
    (x) => `
<div class="esc">
  <p class="q2">${esc(x.prompt.split("\n")[0])}</p>
  <div class="detail tight">
    <div><h4>Dolphin <small>check ${x.cheap.score}/100</small></h4><pre>${esc(x.cheap.answer)}</pre><p class="why">${esc(x.cheap.reason)}</p></div>
    <div><h4>Premium, after escalation <small>check ${x.premium.score}/100</small></h4><pre>${esc(x.premium.answer)}</pre><p class="why">${esc(x.premium.reason)}</p></div>
  </div>
</div>`,
  )
  .join("")}`
    : "";

  const caught = ct ? ct.rows.filter((x) => x.caught).length : 0;
  const checkerTest = ct
    ? `
<h2>Does the checker really catch mistakes?</h2>
<p class="sub">We gave the checker ${ct.rows.length} deliberately wrong answers. It failed <b>${caught} of ${ct.rows.length}</b>, so each would have been sent on to the premium model.</p>
<div class="ct">
${ct.rows
  .map(
    (x) => `<div class="ctrow"><div class="ctq">${esc(x.prompt)}</div><div class="cta">Wrong answer: <code>${esc(x.wrongAnswer)}</code></div><div class="ctv"><span class="pill ${x.caught ? "prem" : "cheap"}">${x.caught ? "Caught" : "Missed"} · ${x.score}/100</span> ${esc(x.reason)}</div></div>`,
  )
  .join("")}
</div>`
    : "";

  const cats = [...new Set(rows.map((x) => x.category))];
  const filters = n
    ? `
<div class="filters">
  <input id="search" type="search" placeholder="Search questions" aria-label="Search questions">
  <div class="chips" role="group" aria-label="Filter">
    <button class="chip on" data-f="all">All (${n})</button>
    <button class="chip" data-f="by:cheap">Answered by Dolphin (${byCheap})</button>
    <button class="chip" data-f="by:premium">Escalated (${n - byCheap})</button>
    ${cats.map((c) => `<button class="chip cap" data-f="cat:${esc(c)}">${esc(c)}</button>`).join("")}
  </div>
  <p id="shown" class="sub"></p>
</div>`
    : "";

  const calc = n
    ? `
<div class="calc">
  <label for="volume">Questions a month <input id="volume" type="number" min="0" step="1000" value="100000"></label>
  <div class="calcout"><span>Cheap First<b id="cf"></b></span><span>Premium only<b id="pr"></b></span><span class="save">You save each month<b id="sv"></b></span></div>
  <p class="sub">Based on the average real cost per question in this benchmark (${usd(cfCost / n)} vs ${usd(prCost / n)}).</p>
</div>
<script>
(function(){var cf=${cfCost / Math.max(n, 1)},pr=${prCost / Math.max(n, 1)},v=document.getElementById("volume");
function f(x){return "$"+x.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}
function u(){var q=Math.max(0,+v.value||0);document.getElementById("cf").textContent=f(q*cf);document.getElementById("pr").textContent=f(q*pr);document.getElementById("sv").textContent=f(q*(pr-cf))}
v.addEventListener("input",u);u();})();
</script>`
    : "";

  const m = r?.models;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cheap First</title>
<meta name="description" content="Answer with Dolphin's cheap model first, check with SERV Reasoning, and only pay for a frontier model when the check fails.">
<meta property="og:title" content="Cheap First: cheap model first, frontier model only when needed">
<meta property="og:url" content="https://cheapfirst.designimp.com/">
<link rel="canonical" href="https://cheapfirst.designimp.com/">
<meta property="og:description" content="${n ? `${saved.toFixed(0)}% cheaper than always using a frontier model, across ${n} questions.` : "Cheap model first, frontier model only when needed."}">
<meta name="theme-color" content="#06080d">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%234fe3ff'/%3E%3Cstop offset='1' stop-color='%232ef2a4'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='32' height='32' rx='8' fill='url(%23g)'/%3E%3Ctext x='16' y='22.5' font-family='Arial' font-weight='700' font-size='18' text-anchor='middle' fill='%2306080d'%3EC%3C/text%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#06080d;--card:#11151f;--card2:rgba(18,22,34,.72);--text:#e8ecf6;--muted:#8b93a7;--soft:#b8bfd0;--line:rgba(140,160,210,.14);--line2:rgba(140,160,210,.28);--cyan:#4fe3ff;--green:#2ef2a4;--violet:#9b7bff;--accent:#4fe3ff;--good:#2ef2a4;--good-soft:rgba(46,242,164,.12);--warn:#ffb547;--warn-soft:rgba(255,181,71,.12);--bad:#ff4d6d;
--sans:"Space Grotesk",system-ui,-apple-system,Segoe UI,sans-serif;--mono:"JetBrains Mono",ui-monospace,Menlo,monospace}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 var(--sans);-webkit-font-smoothing:antialiased}
.bg{position:fixed;inset:0;z-index:-1;pointer-events:none;background:radial-gradient(900px 500px at 15% -10%,rgba(79,227,255,.16),transparent 60%),radial-gradient(800px 500px at 95% 10%,rgba(46,242,164,.12),transparent 60%),linear-gradient(var(--line) 1px,transparent 1px) 0 0/48px 48px,linear-gradient(90deg,var(--line) 1px,transparent 1px) 0 0/48px 48px;-webkit-mask-image:linear-gradient(to bottom,#000 0%,rgba(0,0,0,.35) 60%,transparent 100%);mask-image:linear-gradient(to bottom,#000 0%,rgba(0,0,0,.35) 60%,transparent 100%)}
a{color:var(--cyan)}
.nav{position:sticky;top:0;z-index:10;display:flex;justify-content:space-between;align-items:center;gap:16px;padding:14px max(16px,calc((100vw - 1040px)/2));backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);background:rgba(6,8,13,.6);border-bottom:1px solid var(--line)}
.logo{display:flex;align-items:center;gap:10px;font-weight:600;text-decoration:none;color:var(--text)}
.logo-mark{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;font-weight:700;color:#06080d;background:linear-gradient(135deg,var(--cyan),var(--green));box-shadow:0 0 18px rgba(79,227,255,.4)}
.herogrid{display:grid;grid-template-columns:1fr 290px;gap:36px;align-items:start}
.gradecard{display:block;position:relative;margin-top:8px;padding:22px 22px 18px;border-radius:20px;text-decoration:none;color:var(--text);background:linear-gradient(160deg,rgba(46,242,164,.16),rgba(79,227,255,.06) 60%,var(--card));border:1px solid rgba(46,242,164,.45);box-shadow:0 0 0 1px rgba(46,242,164,.08),0 18px 60px rgba(46,242,164,.18);transition:transform .2s,box-shadow .2s}
.gradecard:hover{transform:translateY(-2px);box-shadow:0 0 0 1px rgba(46,242,164,.2),0 22px 70px rgba(46,242,164,.28)}
.gradecard .gk{font:600 .7rem var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--green)}
.gradecard .gl{display:flex;align-items:center;gap:16px;margin:12px 0 10px}
.gradecard .letter{width:84px;height:84px;flex:none;border-radius:18px;display:grid;place-items:center;font-size:3.4rem;font-weight:700;line-height:1;color:#06080d;background:var(--gc,linear-gradient(135deg,var(--green),var(--cyan)))}
.gradecard .score{font-size:1.9rem;font-weight:700;line-height:1}.gradecard .score small{font-size:.95rem;color:var(--muted);font-weight:500}
.gradecard .by{font-size:.85rem;color:var(--soft);margin-top:6px}
.gradecard .gm{font-size:.82rem;color:var(--muted);margin:0 0 12px}
.gradecard .go{font-weight:600;font-size:.9rem;color:var(--cyan)}
.parrotstrip{display:flex;justify-content:center;flex-wrap:wrap;gap:4px 10px;padding:8px 16px;font-size:.85rem;text-align:center;text-decoration:none;color:#06080d;background:linear-gradient(90deg,#2ef2a4,#ffd84d)}.parrotstrip b{font-weight:600}.parrotstrip:hover span{text-decoration:underline}
.parrotbadge{display:inline-block;margin-top:14px;line-height:0}.parrotbadge img{height:40px;width:auto;max-width:100%}
@media (max-width:820px){.herogrid{grid-template-columns:1fr;gap:24px}.gradecard{max-width:360px}}
.nav nav{display:flex;gap:20px;font-size:.9rem}.nav nav a{text-decoration:none;color:var(--muted);transition:color .2s}.nav nav a:hover{color:var(--text)}
.wrap{max-width:1040px;margin:0 auto;padding:24px 16px 64px}
section{margin:64px 0}
h1,h2,h3{letter-spacing:-.02em;line-height:1.1}
.hero{margin-top:40px}
.kicker{display:inline-flex;align-items:center;gap:8px;font:500 .78rem var(--mono);text-transform:uppercase;letter-spacing:.12em;color:var(--cyan)}
.pulse{width:8px;height:8px;border-radius:50%;background:var(--green);animation:pulse 2s infinite}
@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(46,242,164,.6)}70%{box-shadow:0 0 0 10px rgba(46,242,164,0)}100%{box-shadow:0 0 0 0 rgba(46,242,164,0)}}
.hero h1{font-size:clamp(2.4rem,7vw,4.6rem);font-weight:700;margin:16px 0}
.grad{background:linear-gradient(90deg,var(--cyan),var(--green) 75%);-webkit-background-clip:text;background-clip:text;color:transparent}
.lede{max-width:640px;font-size:1.1rem;color:var(--soft);margin:0 0 28px}
.ctas{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 8px}
.btn{display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:12px;font-weight:600;text-decoration:none;font-size:.95rem}
.btn.primary{background:linear-gradient(135deg,var(--cyan),var(--green));color:#06080d}
.btn.ghost{border:1px solid var(--line2);color:var(--text);background:var(--card2)}
.mono{font-family:var(--mono)}
.flow{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.step{background:var(--card2);border:1px solid var(--line);border-radius:16px;padding:20px}
.step .n{font:500 .8rem var(--mono);color:var(--cyan)}
.step b{display:block;font-size:1.1rem;margin:10px 0 6px}.step span{color:var(--muted);font-size:.92rem}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;margin:36px 0 0;border:1px solid var(--line);border-radius:16px;overflow:hidden;background:var(--line)}
.tile{background:var(--card);padding:18px 20px}
.tile.accent{background:linear-gradient(160deg,rgba(79,227,255,.12),rgba(46,242,164,.08)),var(--card)}
.big{font-size:2rem;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.tile.accent .big{font-size:2.6rem;line-height:1.15}
.vs{font-size:1rem;color:var(--muted);font-weight:500}
.lbl{color:var(--muted);font-size:.85rem;line-height:1.35}.split{margin-top:8px;font-size:.8rem;font-family:var(--mono);color:var(--green)}
h2{font-size:1.6rem;margin:0 0 10px}
.eyebrow{font:500 .75rem var(--mono);text-transform:uppercase;letter-spacing:.12em;color:var(--cyan);margin:0 0 8px}
.sub{color:var(--muted);margin:0 0 18px;max-width:720px}
.calc{background:var(--card2);border:1px solid var(--line);border-radius:16px;padding:20px;margin-top:12px}
.calc label{color:var(--soft)}
.calc input{font:600 1rem var(--mono);width:150px;padding:8px 10px;border:1px solid var(--line2);border-radius:10px;background:var(--bg);color:var(--text)}
.calcout{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:16px 0 6px}
.calcout span{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:12px 14px;color:var(--muted);font-size:.85rem;display:flex;flex-direction:column}
.calcout b{color:var(--text);font:600 1.4rem var(--mono)}.save b{color:var(--green)}
.calc .sub{margin:8px 0 0;font-size:.82rem}
.head,.row summary{display:grid;grid-template-columns:110px 1fr 96px 56px 88px 88px;gap:12px;align-items:center}
.head{font:500 .7rem var(--mono);text-transform:uppercase;letter-spacing:.1em;color:var(--muted);padding:0 16px 8px}
.head .num{text-align:right}
.row{background:var(--card2);border:1px solid var(--line);border-radius:14px;margin:0 0 8px;min-width:0;transition:border-color .2s}
.row:hover,.row[open]{border-color:var(--line2)}
.row summary{padding:14px 16px;cursor:pointer;list-style:none}.row summary::-webkit-details-marker{display:none}
.cat{font:500 .7rem var(--mono);color:var(--muted);text-transform:uppercase;letter-spacing:.08em}
.q{min-width:0;overflow-wrap:anywhere}.q2,.ctq,.cta,.why{overflow-wrap:anywhere}
.num{text-align:right;font-family:var(--mono);font-variant-numeric:tabular-nums}.cost{font-size:.85rem}.muted{color:var(--muted)}
.pill{font:600 .7rem var(--mono);letter-spacing:.04em;padding:4px 8px;border-radius:999px;text-align:center;border:1px solid transparent}
.pill.cheap{background:var(--good-soft);color:var(--good);border-color:rgba(46,242,164,.3)}.pill.prem{background:var(--warn-soft);color:var(--warn);border-color:rgba(255,181,71,.3)}
.detail{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:0 16px 16px}
.detail h4{margin:8px 0 6px;font-size:.9rem}.detail small{color:var(--muted);font-weight:400;font-family:var(--mono);font-size:.75rem}
pre{white-space:pre-wrap;word-break:break-word;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:12px;font:13px/1.5 var(--mono);max-height:320px;overflow:auto;margin:0;color:var(--soft)}
.why{color:var(--muted);font-size:.85rem;margin:8px 0 0}
.esc{background:var(--card2);border:1px solid var(--line);border-left:3px solid var(--warn);border-radius:14px;margin:0 0 12px;padding:16px 0 4px}
.q2{margin:0 16px 6px;font-weight:600}.detail.tight{padding-top:0}
.ct{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}.ctrow{background:var(--card2);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.ctq{font-weight:600;margin-bottom:6px;font-size:.95rem}.cta{font-size:.85rem;margin-bottom:8px;color:var(--soft)}.ctv{font-size:.82rem;color:var(--muted)}
code{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:1px 6px;font:12px var(--mono);word-break:break-word;color:var(--text)}
.filters{margin:0 0 14px}.filters input{font:inherit;width:100%;max-width:380px;padding:10px 14px;border:1px solid var(--line2);border-radius:12px;background:var(--card);color:var(--text);margin-bottom:12px}
.filters input:focus,.calc input:focus{outline:2px solid var(--cyan);outline-offset:1px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.chip{font:500 .8rem var(--sans);padding:6px 12px;border-radius:999px;border:1px solid var(--line2);background:var(--card);color:var(--soft);cursor:pointer;transition:all .15s}.chip:hover{color:var(--text)}.chip.cap{text-transform:capitalize}
.chip.on{background:linear-gradient(135deg,var(--cyan),var(--green));border-color:transparent;color:#06080d}
.filters .sub{margin:0;font:.78rem var(--mono)}
.models{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:0 0 14px}
.model{background:var(--card2);border:1px solid var(--line);border-radius:14px;padding:16px}
.model .role{font:500 .7rem var(--mono);text-transform:uppercase;letter-spacing:.1em;color:var(--cyan)}
.model b{display:block;margin:8px 0 4px}.model span{color:var(--muted);font-size:.85rem;font-family:var(--mono)}
.notes{color:var(--muted);font-size:.9rem;padding-left:18px}.notes li{margin:4px 0}
footer{margin-top:64px;padding:24px max(16px,calc((100vw - 1040px)/2));border-top:1px solid var(--line);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;color:var(--muted);font-size:.85rem}
footer a{color:var(--soft)}
.empty{color:var(--muted)}
.ask{background:var(--card2);border:1px solid var(--line2);border-radius:16px;padding:14px}
.ask textarea{width:100%;font:16px/1.5 var(--sans);background:transparent;border:0;color:var(--text);resize:vertical;min-height:72px;outline:none}
.askbar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:12px}
.examples{display:flex;flex-wrap:wrap;gap:6px}.btn{border:0;cursor:pointer;font-family:var(--sans)}.btn:disabled{opacity:.6;cursor:wait}
.answer{margin-top:12px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px}
.ahead{display:flex;align-items:center;gap:10px;margin-bottom:10px;font-size:.8rem}
.ameta{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:10px;color:var(--muted);font-size:.85rem}.ameta b{color:var(--text);font-family:var(--mono)}
.steps{display:flex;gap:16px;flex-wrap:wrap;font:.8rem var(--mono);color:var(--muted)}.steps .on{color:var(--cyan)}.steps .on::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--cyan);margin-right:8px;animation:pulse 1.4s infinite}
.err{color:var(--warn);margin:0}.rej{margin-top:10px;color:var(--muted);font-size:.85rem}.rej summary{cursor:pointer}.rej pre{margin-top:8px}

@media (max-width:820px){.tiles{grid-template-columns:1fr 1fr}.tile.accent,.tile:last-child{grid-column:1/-1}.flow,.models,.ct,.calcout{grid-template-columns:1fr}}
@media (max-width:720px){.nav nav a:not(.gh):not(.stats){display:none}.head{display:none}.row summary{grid-template-columns:1fr auto;grid-template-areas:"cat pill" "q q" "num cost"}.row summary .cat{grid-area:cat}.row summary .pill{grid-area:pill}.row summary .q{grid-area:q}.row summary .num:not(.cost){grid-area:num;text-align:left}.row summary .cost:not(.muted){grid-area:cost}.row summary .muted{display:none}.detail{grid-template-columns:1fr}}
</style>
</head>
<body>
<div class="bg"></div>
<a class="parrotstrip" href="${PARROT_URL}/?ref=cheap-first"><b>Cheap First is made by the team behind Agent Parrot</b><span>the AI agent directory where agents get tested →</span></a>
<header class="nav">
  <a class="logo" href="#top"><span class="logo-mark">C</span>Cheap First</a>
  <nav><a href="#try">Try it</a><a href="#how">How it works</a><a href="#public">Public run</a><a href="#api">API</a><a href="#mcp">MCP</a><a class="stats" href="${statsPage}">Live stats</a><a href="#escalated">Escalations</a><a href="#hard">Hard test</a><a href="#results">All results</a><a class="gh" href="${REPO}">GitHub</a></nav>
</header>
<main class="wrap" id="top">
<section class="hero">
<div class="herogrid"><div>
  <span class="kicker"><span class="pulse"></span>Live · Cheap model first, checked</span>
  <h1>Cheap-model prices,<br><span class="grad">most of the time.</span></h1>
  <p class="lede">Most questions don't need a frontier model. Cheap First answers with Dolphin's very cheap model, has SERV Reasoning check the answer, and only pays for a premium model when the check fails.</p>
${heroClaim()}
  <div class="ctas"><a class="btn primary" href="#try">Try it live</a><a class="btn ghost" href="${statsPage}">Live stats</a><a class="btn ghost" href="#calc">Work out your savings</a><a class="btn ghost" href="#escalated">See the safety net</a></div>
</div>
<div>
${gradeCard()}
<a class="parrotbadge" href="${PARROT_URL}/agents/cheap-first?from=badge" title="Cheap First on Agent Parrot"><img src="${PARROT_URL}/badge.svg?ref=cheap-first&amp;style=dark&amp;accent=2ef2a4" alt="Agent Parrot" height="40"></a>
</div>
</div>
  ${tiles}
</section>
${publicSection()}
<section id="try">
  <p class="eyebrow">Try it live</p>
  <h2>Ask your own question.</h2>
  <p class="sub">It runs for real: Dolphin answers, a second cheap sample checks numbers and choices, SERV grades anything else, and the premium model steps in only if the check fails. You'll see who answered and what it cost. Calling it from an agent? Use the <a href="#mcp">MCP server</a>.</p>
  <form class="ask" id="ask">
    <textarea id="askq" maxlength="600" rows="3" placeholder="e.g. How many times does the letter r appear in strawberry?" aria-label="Your question"></textarea>
    <div class="askbar">
      <div class="examples">
        <button type="button" class="chip ex">What is 17% of 2,450?</button>
        <button type="button" class="chip ex">Explain x402 in two sentences.</button>
        <button type="button" class="chip ex">Write a haiku about cheap tokens.</button>
      </div>
      <button class="btn primary" id="askbtn" type="submit">Ask</button>
    </div>
  </form>
  <div class="answer" id="askout" hidden></div>
</section>
<script>
(function(){var URL=${JSON.stringify(ASK_URL)},f=document.getElementById("ask"),q=document.getElementById("askq"),b=document.getElementById("askbtn"),o=document.getElementById("askout");
function esc(t){return String(t).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
function money(x){return x>=0.01?"$"+x.toFixed(2):x>=0.0001?"$"+x.toFixed(4):"$"+x.toFixed(6)}
[].forEach.call(document.querySelectorAll(".chip.ex"),function(c){c.addEventListener("click",function(){q.value=c.textContent;q.focus()})});
f.addEventListener("submit",function(e){e.preventDefault();var v=q.value.trim();if(!v){q.focus();return}
b.disabled=true;b.textContent="Thinking…";o.hidden=false;o.innerHTML='<div class="steps"><span class="on">Dolphin is answering</span><span>SERV is checking</span></div>';
var t=setTimeout(function(){var s=o.querySelectorAll(".steps span");if(s[1])s[1].className="on"},2500);
fetch(URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({question:v})}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(x){var j=x.j;
if(!x.ok){o.innerHTML='<p class="err">'+esc(j.error||"Something went wrong.")+'</p>';return}
var prem=j.answeredBy==="premium";
o.innerHTML='<div class="ahead"><span class="pill '+(prem?"prem":"cheap")+'">'+(prem?"ESCALATED":"DOLPHIN")+'</span><span class="mono muted">'+esc(j.model)+'</span></div>'+
'<pre>'+esc(j.answer)+'</pre>'+
'<div class="ameta"><span>'+(prem?"Dolphin's check":"Check")+' <b>'+j.check.score+'/100</b></span><span>Cost <b>'+money(j.costUsd)+'</b></span><span>Time <b>'+(j.ms/1000).toFixed(1)+'s</b></span></div>'+
'<p class="why">'+(prem?"Why Dolphin's answer was rejected: ":"")+esc(j.check.reason)+'</p>'+(prem&&j.cheapAnswer?'<details class="rej"><summary>Dolphin\\'s rejected answer</summary><pre>'+esc(j.cheapAnswer)+'</pre></details>':"")
}).catch(function(){o.innerHTML='<p class="err">Couldn\\'t reach the live demo. Please try again in a moment.</p>'}).then(function(){clearTimeout(t);b.disabled=false;b.textContent="Ask"})});})();
</script>
<section id="how">
  <p class="eyebrow">How it works</p>
  <h2>Cheap first. Premium only when it matters.</h2>
  <p class="sub">Every question takes the same three steps. Almost all of them stop at step two.</p>
  <div class="flow">
    <div class="step"><span class="n">01</span><b>Dolphin answers</b><span>DeepSeek V4.1 Flash on the Dolphin network, about $0.07 per million output tokens.</span></div>
    <div class="step"><span class="n">02</span><b>Check</b><span>A number or a choice is checked by another cheap sample and by evaluating any equation. Anything else is scored by a small SERV model.</span></div>
    <div class="step"><span class="n">03</span><b>Escalate only if needed</b><span>Below ${r?.passMark ?? 75}, the question goes to a frontier model on SERV instead.</span></div>
  </div>
</section>
${liveSection()}
<section id="api">
  <p class="eyebrow">Use it in your app</p>
  <h2>$0.005 per answer. No sign-up.</h2>
  <p class="sub">Send questions to the Cheap First API and pay per answer in USDC on Base with <a href="https://www.x402.org">x402</a>. Any x402 client or agent wallet pays automatically, and you're only charged when an answer comes back. That's about half the cost of sending every question to a premium model.</p>
  <div class="flow">
    <div class="step"><span class="n">01</span><b>Call the API</b><span>POST <code>{"question": "..."}</code> to <code>/api/pay</code>. Without payment it replies 402 with the price and where to pay.</span></div>
    <div class="step"><span class="n">02</span><b>Your client pays</b><span>An x402 client signs $0.005 in USDC on Base and retries. No account or API key.</span></div>
    <div class="step"><span class="n">03</span><b>Get the answer</b><span>You get the answer, who answered and the check score. If anything fails, the payment isn't taken.</span></div>
  </div>
  <pre style="margin-top:16px">import { wrapFetchWithPayment } from "x402-fetch";
import { privateKeyToAccount } from "viem/accounts";

const pay = wrapFetchWithPayment(fetch, privateKeyToAccount(process.env.PRIVATE_KEY));
const res = await pay("https://cheap-first.vercel.app/api/pay", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ question: "What is 17% of 2,450?" }),
});
console.log(await res.json()); // { answer, answeredBy, model, check, costUsd, savedUsd, paid }</pre>
${CARD_LINK ? `<p class="sub" style="margin-top:16px">No crypto wallet? <a href="${CARD_LINK}">Pay by card for a prepaid API key</a>: $5 buys 1,000 answers. Use it as the <code>apiKey</code> below, or as <code>Authorization: Bearer cf_...</code> on <code>/api/pay</code>.</p>` : ""}
  <h3 style="margin-top:24px">Already using an OpenAI-style client? Change one line.</h3>
  <p class="sub">Cheap First also speaks the OpenAI chat format at <code>/api/v1</code>, with conversation history, system prompts and streaming. Point your client's base URL at it and pay per answer the same way. Pick <code>cheap-first</code>, <code>cheap-first-strict</code> (escalates more often) or <code>cheap-first-budget</code> (cheapest). Every reply includes a <code>cheap_first</code> field with who answered, the cost and the saving.</p>
  <pre style="margin-top:16px">import OpenAI from "openai";
import { wrapFetchWithPayment } from "x402-fetch";
import { privateKeyToAccount } from "viem/accounts";

const client = new OpenAI({
  baseURL: "https://cheapfirst.designimp.com/api/v1", // the one line that changes
  apiKey: "x402", // not used: each answer is paid with x402
  fetch: wrapFetchWithPayment(fetch, privateKeyToAccount(process.env.PRIVATE_KEY)),
});
const reply = await client.chat.completions.create({
  model: "cheap-first",
  messages: [{ role: "user", content: "What is 17% of 2,450?" }],
});
console.log(reply.choices[0].message.content);</pre>
</section>
${mcpSection()}
<section id="verify">
  <p class="eyebrow">Output verifier</p>
  <h2>Check another agent's work before you pay it.</h2>
  <p class="sub">The same checker that keeps Cheap First honest, on its own. Send the task and the hired agent's answer. You get pass or fail, a score and a one-line reason, and your code pays the agent only on a pass. We never hold your money, and we don't keep the task or answer: the receipt only has their fingerprints. In our tests the checker caught 93% of real mistakes from weaker models.</p>
  <div class="flow">
    <div class="step"><span class="n">$0.02</span><b>Standard</b><span><code>/api/verify</code>, checked by SERV's GPT-6 Luna.</span></div>
    <div class="step"><span class="n">$0.005</span><b>Quick</b><span><code>/api/verify/quick</code>, checked by Dolphin. About ten times cheaper for us to run.</span></div>
    <div class="step"><span class="n">Free</span><b>Try it</b><span><code>/api/verify/free</code>, quick checks, a few a day.</span></div>
  </div>
  <pre style="margin-top:16px">const check = await pay("https://cheap-first.vercel.app/api/verify", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ task, answer: hiredAgentAnswer, criteria: "optional", passMark: 75 }),
}).then((r) => r.json());
if (check.verdict === "pass") await payTheAgent(); // { verdict, score, reason, receipt }</pre>
  <p class="sub" style="margin-top:12px">Not sure which agent to hire? <a href="https://grader.designimp.com/trust-check/">Check its grade on Agent Report Card</a> first.</p>
</section>
<section id="calc">
  <p class="eyebrow">Savings calculator</p>
  <h2>What would you save?</h2>

${calc}
</section>
${escalations ? `<section id="escalated"><p class="eyebrow">The safety net</p>${escalations}</section>` : ""}
${hardSection()}
${checkerTest ? `<section id="checker"><p class="eyebrow">Checker test</p>${checkerTest}</section>` : ""}
${reppoSection}
<section id="results">
<p class="eyebrow">All results</p>
<h2>Every question, both ways</h2>
<p class="sub">Tap a question to see both answers and what the checker said.</p>
${filters}
<div class="head"><span>Type</span><span>Question</span><span>Answered by</span><span class="num">Quality</span><span class="num">Cheap First</span><span class="num">Premium only</span></div>
<div id="rows">${table}</div>
<p id="none" class="sub" hidden>No questions match.</p>
<script>
(function(){var f="all",q="",rows=[].slice.call(document.querySelectorAll("#rows .row")),s=document.getElementById("search");
function apply(){var n=0;rows.forEach(function(r){var ok=(f==="all"||(f.indexOf("by:")===0&&r.dataset.by===f.slice(3))||(f.indexOf("cat:")===0&&r.dataset.cat===f.slice(4)))&&(!q||r.dataset.text.indexOf(q)>=0);r.hidden=!ok;if(ok)n++});
document.getElementById("shown").textContent="Showing "+n+" of "+rows.length;document.getElementById("none").hidden=n>0}
[].forEach.call(document.querySelectorAll(".filters .chip"),function(b){b.addEventListener("click",function(){[].forEach.call(document.querySelectorAll(".filters .chip"),function(c){c.classList.remove("on")});b.classList.add("on");f=b.dataset.f;apply()})});
if(s)s.addEventListener("input",function(){q=s.value.trim().toLowerCase();apply()});apply();})();
</script>
</section>
<section id="measured">
<p class="eyebrow">Method</p>
<h2>How it was measured</h2>
${m ? `<div class="models">
  <div class="model"><span class="role">Cheap</span><b>${esc(m.cheap.label)}</b><span>$${m.cheap.inputPerM} in · $${m.cheap.outputPerM} out / M tokens</span></div>
  <div class="model"><span class="role">Checker</span><b>${esc(m.checker.label.replace(" (checker)", ""))}</b><span>$${m.checker.inputPerM} in · $${m.checker.outputPerM} out / M tokens</span></div>
  <div class="model"><span class="role">Premium</span><b>${esc(m.premium.label)}</b><span>$${m.premium.inputPerM} in · $${m.premium.outputPerM} out / M tokens</span></div>
</div>` : ""}
<ul class="notes">
  <li>Every cost comes from the token counts each API returned, nothing is estimated. The checker's cost is included in Cheap First's total.</li>
  <li>Both final answers on this page are scored by the same checker against the same written criteria. The public GSM8K and ARC-Challenge run is graded by code, and the checker does not see the answer key. That result is the public section above, read from data/public-benchmark.json.</li>
  ${r ? `<li>Last run ${esc(r.ranAt.slice(0, 16).replace("T", " "))} UTC.</li>` : ""}
</ul>
</section>
</main>
<footer><span>Cheap First · from the makers of <a href="${PARROT_URL}/?ref=cheap-first">Agent Parrot</a></span><span>Started at SERV Hackathon 02 · Dolphin + SERV Reasoning · <a href="${REPO}">GitHub</a> · <a href="https://stats.uptimerobot.com/qX2nWP1BOo">Uptime</a> · <a href="https://mcprush.com/to/cheap-first-mcp?ref=badge">MCP on mcprush</a> · <a href="/terms.html">Terms</a></span></footer>
${visitSnippet("cf", ON_PAGES ? HIT_URL : "/api/hit")}
</body></html>
`;
}

/** Install notes for the MCP server. Kept out of the page template so the JSON samples stay literal. */
function mcpSection(): string {
  const cursor = `{
  "mcpServers": {
    "cheap-first": {
      "url": "https://cheapfirst.designimp.com/mcp"
    }
  }
}`;
  const paid = `{
  "mcpServers": {
    "cheap-first": {
      "url": "https://cheapfirst.designimp.com/mcp",
      "headers": { "Authorization": "Bearer cf_..." }
    }
  }
}`;
  return `<section id="mcp">
  <p class="eyebrow">MCP</p>
  <h2>Give it to Claude, Cursor, or any agent.</h2>
  <p class="sub">Cheap First is an MCP server at <code>https://cheapfirst.designimp.com/mcp</code> (<code>/api/mcp</code> is the same address). <code>ask_cheap_first</code> takes a question and an optional mode (<code>strict</code>, <code>balanced</code>, <code>budget</code>) and returns the answer, whether it escalated, the check score, the cost and the estimated saving. <code>cheap_first_stats</code> returns the benchmark numbers. Free calls use the same limits as the box above. A prepaid key, or $0.005 in USDC on Base with x402, uses the paid API.</p>
  <p class="sub">Cursor reads <code>~/.cursor/mcp.json</code>. Leave the header off for the free demo.</p>
  <pre>${esc(cursor)}</pre>
  <pre style="margin-top:12px">${esc(paid)}</pre>
  <p class="sub" style="margin-top:16px">Claude Desktop: Settings, Connectors, Add custom connector, and paste the URL. Claude Code wants <code>"type": "http"</code> next to <code>url</code> in <code>.mcp.json</code>. A client that can only launch a process can run <code>npm run mcp</code> from a checkout of this repo (it forwards to the hosted server, so the limits still apply). Set <code>CHEAP_FIRST_API_KEY</code> to a prepaid key. To pay with x402 from an HTTP client, send the header <code>X-Cheap-First-Paid: 1</code> and retry the 402 the way you would for <code>/api/pay</code>.</p>
<p class="sub" style="margin-top:16px">Also listed on mcprush: <a href="https://mcprush.com/to/cheap-first-mcp?ref=badge"><img height="20" src="https://mcprush.com/badge/cheap-first-mcp/score.svg" alt="Cheap First MCP on mcprush" style="vertical-align:middle" /></a></p>
</section>`;
}

const ARC_REPORT = "https://grader.designimp.com/agents/cheap-first/";
const ARC_DATA = "https://raw.githubusercontent.com/robd-hub/agent-report-card/main/data/results/cheap-first.json";
/** Agent Report Card's Trust Check for this agent (grade plus advice); the page asks it first, like any agent would before hiring us. */
const ARC_TRUST = "https://grader.designimp.com/trust/cheap-first.json";
interface ArcRun { date: string; score: number; grade: string; provisional?: boolean }
/** Latest Agent Report Card grade, read at build time; the page refreshes it in the browser so a new monthly grade shows without a redeploy. */
let arc: ArcRun | null = null;
try {
  const res = await fetch(ARC_DATA, { signal: AbortSignal.timeout(8000) });
  if (res.ok) arc = latest((await res.json()).runs);
} catch {}
arc ??= { date: "2026-11-16T16:06:31.288Z", score: 98, grade: "A" };
function latest(runs: ArcRun[] | undefined): ArcRun | null {
  return runs?.length ? [...runs].sort((a, b) => b.date.localeCompare(a.date))[0] : null;
}
function gradeCard(): string {
  const day = new Date(arc!.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `<a class="gradecard" id="gradecard" href="${ARC_REPORT}" title="See the full report card">
  <div class="gk">Graded by our own grader</div>
  <div class="gl"><div class="letter" id="gc-letter">${esc(arc!.grade)}</div><div><div class="score"><span id="gc-score">${arc!.score}</span><small>/100</small></div><div class="by">Agent Report Card</div></div></div>
  <p class="gm">Agent Report Card is ours too, so the grade is marked self-graded. Its two judges and Reppo's independent panel score the answers. Regraded each month, last on <span id="gc-date">${esc(day)}</span>.</p>
  <p class="gm" id="gc-trust" hidden>Live Trust Check: <b id="gc-advice"></b></p>
  <span class="go">See the full report card →</span>
</a>
<script>
const advice={rely:"safe to rely on",check:"use it, but check answers that matter",avoid:"don't rely on it"};
fetch(${JSON.stringify(ARC_TRUST)}).then(r=>r.ok?r.json():null).then(t=>{if(!t||!t.graded)return null;
document.getElementById("gc-advice").textContent=advice[t.advice]||t.advice;document.getElementById("gc-trust").hidden=false;
return {runs:[{date:t.testedAt,score:t.score,grade:t.grade}]};}).catch(()=>null)
.then(d=>d||fetch(${JSON.stringify(ARC_DATA)}).then(r=>r.ok?r.json():null)).then(d=>{if(!d||!d.runs||!d.runs.length)return;const r=d.runs.slice().sort((a,b)=>b.date.localeCompare(a.date))[0];
document.getElementById("gc-letter").textContent=r.grade;document.getElementById("gc-score").textContent=r.score;
document.getElementById("gc-date").textContent=new Date(r.date).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const c={A:"linear-gradient(135deg,#2ef2a4,#4fe3ff)",B:"linear-gradient(135deg,#a3e635,#2ef2a4)",C:"#ffb547",D:"#fb923c",F:"#ff4d6d"}[r.grade];if(c)document.getElementById("gc-letter").style.background=c;}).catch(()=>{});
</script>`;
}

/** A short live-totals strip. The numbers come from /api/stats in the browser, so a rebuild is not required. */
function liveSection(): string {
  return `<section id="live">
  <p class="eyebrow">Production</p>
  <h2>What the live API is doing.</h2>
  <p class="sub">Totals from answers the server actually returned. Questions and keys are not stored. <a href="${statsPage}">Open the stats page</a> for the since date, the saving, and what a real catch means.</p>
  <div id="livetiles"><p class="sub">Loading live totals…</p></div>
</section>
<script>
(function(){
  var box=document.getElementById("livetiles"), page=${JSON.stringify(statsPage)};
  function esc(t){return String(t).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
  function num(n){n=Number(n);return Number.isFinite(n)?n.toLocaleString("en-US"):"—"}
  function money(n){n=Number(n);if(!Number.isFinite(n))return "—";var s=n<0?"-":"",v=Math.abs(n);if(v===0)return "$0.00";if(v>=0.01)return s+"$"+v.toFixed(2);if(v>=0.0001)return s+"$"+v.toFixed(4);return s+"$"+v.toFixed(6)}
  function rate(part,whole){part=Number(part);whole=Number(whole);return whole>0?((part/whole)*100).toFixed(1)+"%":"—"}
  fetch(${JSON.stringify(statsJson)}).then(function(r){if(!r.ok)throw new Error();return r.json()}).then(function(s){
    if(!s||!s.configured){box.innerHTML='<p class="sub">Live totals are not being recorded yet. The stats page names the Upstash variables to set.</p>';return}
    if(!s.reachable){box.innerHTML='<p class="sub">The store could not be read just now. <a href="'+esc(page)+'">Try the stats page</a>.</p>';return}
    var since=s.since?esc(String(s.since).slice(0,16).replace("T"," ")+" UTC"):"—";
    if(!s.requests){box.innerHTML='<p class="sub">No production answers recorded yet. Since '+since+'.</p>';return}
    var saved=s.savingPct==null?"":" ("+esc(s.savingPct)+"%)";
    box.innerHTML='<p class="sub">Since <b>'+since+'</b></p><div class="tiles">'+
      '<div class="tile"><div class="big">'+num(s.requests)+'</div><div class="lbl">answers returned</div></div>'+
      '<div class="tile"><div class="big">'+rate(s.escalated,s.requests)+'</div><div class="lbl">'+num(s.escalated)+' escalated</div></div>'+
      '<div class="tile"><div class="big">'+money(s.savedUsd)+'</div><div class="lbl">saved against always-premium pricing'+saved+'</div></div>'+
      '<div class="tile"><div class="big">'+num(s.realCatches)+'</div><div class="lbl">real catches</div></div></div>';
  }).catch(function(){box.innerHTML='<p class="sub">Live totals could not be loaded. <a href="'+esc(page)+'">Open the stats page</a>.</p>'});
})();
</script>`;
}

/** Shown from a finished data/public-benchmark.json. An unfinished file is described as not run. */
/** The public result in the hero, with its limits in the same line (AGENTS.md: never claim "same quality"). */
function heroClaim(): string {
  const report = loadPublicReport();
  if (!report) return "";
  return `  <p class="lede heroclaim">${esc(report.claim)} It is slower, and the checker did not lift accuracy on that run. <a href="#public">See the public run</a></p>`;
}

function publicSection(): string {
  const report = loadPublicReport();
  if (!report) {
    return `<section id="public">
<p class="eyebrow">Public questions</p>
<h2>Questions this project did not write.</h2>
<p class="sub">The figures above are the in-house set. <code>npm run public-benchmark</code> repeats the comparison on a fixed GSM8K and ARC-Challenge sample, graded by code against the published answers. No completed public run is in this build, so there is no public accuracy or cost figure here.</p>
<p class="sub"><a href="${REPO}#public-questions">Sample pins and the command</a></p>
</section>`;
  }
  return publicResultsHtml(report);
}

/** The hard benchmark (docs/hard-benchmark.md): answers graded by code, plus the checker on real weak-model mistakes. */
function hardSection(): string {
  const read = (f: string) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null);
  const sets = [read("data/hard-results.json"), read("data/stress-results.json")].filter(Boolean) as {
    summary: { questions: number; correct: { cheapAlone: number; cheapFirst: number; premium: number }; costUsd: { cheapFirst: number; premium: number }; escalated: number };
  }[];
  const real = read("data/real-mistakes.json") as { summary: { overall: { wrong: number; caught: number; falseAcceptances: number; right: number; falseAlarms: number } } } | null;
  if (!sets.length) return "";
  const sum = (f: (x: (typeof sets)[number]["summary"]) => number) => sets.reduce((a, x) => a + f(x.summary), 0);
  const n = sum((x) => x.questions);
  const cf = sum((x) => x.costUsd.cheapFirst);
  const pr = sum((x) => x.costUsd.premium);
  const o = real?.summary.overall;
  return `<section id="hard">
<p class="eyebrow">Harder questions</p>
<h2>Too easy? So we made it harder.</h2>
<p class="sub">${n} hard, real-world style questions: multi-step maths, trick facts, strict format rules, tools that fail, messy data and a "breaking point" round. Every answer is marked right or wrong by code against a known correct answer, and the checker never sees that answer.</p>
<div class="tiles">
  <div class="tile accent"><div class="big">${((1 - cf / pr) * 100).toFixed(0)}%</div><div class="lbl">cheaper on ${n} hard questions (${usd(cf)} vs ${usd(pr)})</div></div>
  <div class="tile"><div class="big">${sum((x) => x.correct.cheapFirst)}/${n}</div><div class="lbl">correct for Cheap First, and ${sum((x) => x.correct.premium)}/${n} for premium only, checked by code</div></div>
  ${o ? `<div class="tile"><div class="big">${o.caught}/${o.wrong}</div><div class="lbl">real wrong answers from 3 weaker models caught by the checker (${((o.caught / o.wrong) * 100).toFixed(0)}%)</div></div>
  <div class="tile"><div class="big">${o.falseAlarms}/${o.right}</div><div class="lbl">right answers flagged by mistake, which costs money but never quality</div></div>` : ""}
</div>
<ul class="notes">
  <li>Dolphin got ${sum((x) => x.correct.cheapAlone)} of ${n} right by itself. Its one miss was a blank answer, which goes straight to the premium model.</li>
  ${o ? `<li>Of the ${o.falseAcceptances} wrong answers the checker let through, 5 only used the wrong status label and made nothing up. 4 were really wrong, mostly facts the checker also had wrong.</li>` : ""}
  <li>Full method, every question and the weak spots: <a href="${REPO}/blob/main/docs/hard-benchmark.md">the hard benchmark write-up</a>.</li>
</ul>
</section>`;
}

const results = fs.existsSync("data/results.json") ? (JSON.parse(fs.readFileSync("data/results.json", "utf8")) as Results) : null;
/** Reppo's independent judges on a sample of questions (scripts/reppo-sample.ts), if it has been run. */
interface ReppoSample { judged: number; cheapFirstAvg: number | null; premiumAvg: number | null; ranAt: string }
const reppo = fs.existsSync("data/reppo-sample.json") ? (JSON.parse(fs.readFileSync("data/reppo-sample.json", "utf8")) as ReppoSample) : null;
const reppoSection =
  reppo && reppo.judged > 0
    ? `<section id="independent"><p class="eyebrow">Independent check</p><h2>Judged by someone else, too</h2>
<p class="sub">The quality scores above come from our own checker. To check them, <a href="https://reppo.xyz">Reppo</a>'s panel of independent judges scored ${reppo.judged} questions both ways, one or more from each category: <b>Cheap First ${reppo.cheapFirstAvg}</b> vs <b>premium only ${reppo.premiumAvg}</b> out of 100 (${reppo.ranAt.slice(0, 10)}). These were questions where Cheap First kept the cheap answer, so it's a check that the cheap answers it keeps are as good as the premium ones.</p></section>`
    : "";
const checkerTest = fs.existsSync("data/checker-test.json") ? (JSON.parse(fs.readFileSync("data/checker-test.json", "utf8")) as CheckerTest) : null;
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/index.html", page(results, checkerTest));
fs.writeFileSync("out/terms.html", termsPage());

/** Terms, refunds and privacy in plain words. Keep in step with Agent Parrot's /terms, /refunds and /privacy (same owner). */
function termsPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Terms, refunds and privacy · Cheap First</title><link rel="canonical" href="https://cheapfirst.designimp.com/terms.html">
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#e8ecf4;background:#0b0e14}a{color:#7cc4ff}h2{margin-top:28px}.m{color:#9aa4b8}</style></head><body>
<p><a href="/">← Cheap First</a></p>
<h1>Terms, refunds and privacy</h1><p class="m">Last changed 18 December 2026</p>
<p>Cheap First is run by Rob Doughty (designimp.com), who also runs <a href="${PARROT_URL}">Agent Parrot</a>. By using it you agree to these terms.</p>
<h2>Answers come from AI models</h2>
<p>Every answer is written by an AI model and can be wrong, even after the check. Don't rely on one for medical, legal, money or safety decisions without checking it. Benchmark figures describe the published runs, not every question.</p>
<h2>No warranty, limited liability</h2>
<p>The site, API and MCP tools are provided as they are, without warranty of any kind, and may be slow, limited or unavailable. As far as the law allows, we are not liable for indirect or consequential loss, and our total liability to you is limited to what you paid us in the 12 months before the claim, or US$50 if you paid nothing.</p>
<h2>Paying and refunds</h2>
<p>Paid answers are charged per call in USDC (x402); trial keys are free. An answer you were charged for that never arrived is refunded on request; an answer that arrived is not refunded because you disagree with it. Refunds go back to the wallet that paid.</p>
<h2>Your questions</h2>
<p>Your question is sent to the model providers that answer and check it (Dolphin, and OpenServ's SERV for the checker and premium model). Cheap First's own records keep totals only, never your question or answer. Your network address is used for one hour to apply the free limits. Visits are counted as page, link tag and referring site, with no cookies. Don't send secrets or personal details in a question.</p>
<h2>Contact</h2>
<p>Use the contact address on Agent Parrot's <a href="${PARROT_URL}/terms">terms page</a>.</p>
</body></html>`;
}
// The logo, served at /icon.png. server.json and the MCP serverInfo point MCP directories at it.
fs.copyFileSync("brand/icon.png", "out/icon.png");
console.log(`Built out/index.html from ${results?.rows.length ?? 0} results.`);
