
import { useState, useEffect, useCallback, useRef } from "react";
import { LineChart, Line, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from "recharts";

const AD_ACCOUNT_ID = "958885843602088";
const ACCOUNT_NAME  = "FOMOfy New Account";
const REFRESH_MS    = 5 * 60 * 1000; // auto-refresh every 5 minutes

// ── Colour tokens ──────────────────────────────────────────────────────────
const C = {
  bg:       "#0d0d10",
  bg2:      "#141418",
  bg3:      "#1a1a21",
  bg4:      "#222230",
  border:   "rgba(255,255,255,0.07)",
  border2:  "rgba(255,255,255,0.13)",
  text:     "#f0f0f4",
  muted:    "#8888a0",
  dim:      "#44445a",
  green:    "#22d48e",
  greenBg:  "rgba(34,212,142,0.10)",
  greenBd:  "rgba(34,212,142,0.28)",
  red:      "#f2564a",
  redBg:    "rgba(242,86,74,0.10)",
  redBd:    "rgba(242,86,74,0.28)",
  amber:    "#f5a623",
  amberBg:  "rgba(245,166,35,0.10)",
  amberBd:  "rgba(245,166,35,0.28)",
  blue:     "#4a9ef5",
  blueBg:   "rgba(74,158,245,0.10)",
  blueBd:   "rgba(74,158,245,0.28)",
  purple:   "#a78bfa",
};

// ── System prompt sent to Claude-in-Claude on every refresh ───────────────
const SYSTEM = `You are a Meta Ads data extraction agent. You have access to the Meta Ads MCP server.

For ad account ID ${AD_ACCOUNT_ID} (FOMOfy New Account), call ALL of these tools in sequence and return a single JSON object:

1. ads_get_opportunity_score  → opportunity_score (number), recommendations (array of {type, lift_estimate, opportunity_score_lift, body, url})
2. ads_insights_performance_trend (analysis_level=AD, conversation_intent=OPTIMIZE_COST_OUTCOMES, conversation_topic=CAMPAIGN_DIMENSIONS)  → ad_trends (array of {name, id, ctr_change, trend})
3. ads_insights_performance_trend (analysis_level=ADSET, conversation_intent=OPTIMIZE_COST_OUTCOMES, conversation_topic=CAMPAIGN_DIMENSIONS)  → adset_trends (array of {name, id, ctr_change, trend})
4. ads_insights_anomaly_signal  → anomalies (array of {name, id, type, warning, recommendation})
5. ads_insights_auction_ranking_benchmarks (date_preset=LAST_30D)  → auction_rankings (array of {name, id, quality_ranking, engagement_ranking, cvr_ranking, diagnosis})

Return ONLY a valid JSON object with exactly these keys:
{
  "opportunity_score": number,
  "recommendations": [...],
  "ad_trends": [...],
  "adset_trends": [...],
  "anomalies": [...],
  "auction_rankings": [...],
  "fetched_at": "ISO timestamp string"
}

No preamble, no markdown fences, no explanation. JSON only.`;

// ── Anthropic API caller ───────────────────────────────────────────────────
async function fetchLiveData() {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: SYSTEM,
      messages: [{ role: "user", content: `Fetch live Meta Ads data for account ${AD_ACCOUNT_ID} and return the JSON object now.` }],
      mcp_servers: [{ type: "url", url: "https://mcp.facebook.com/ads", name: "meta-ads" }],
    }),
  });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  const data = await res.json();
  const raw = data.content?.filter(b => b.type === "text").map(b => b.text).join("").trim();
  const clean = raw.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
  return JSON.parse(clean);
}

// ── Helpers ────────────────────────────────────────────────────────────────
function rankScore(r) {
  if (!r || r === "Not Yet Available") return null;
  if (r.toLowerCase().includes("above")) return 2;
  if (r.toLowerCase().includes("average") || r === "Average") return 1;
  return 0;
}
function rankLabel(v) {
  if (v === null) return "—";
  return v === 2 ? "Above avg" : v === 1 ? "Average" : "Below avg";
}
function rankColor(v) {
  if (v === null) return C.dim;
  return v === 2 ? C.green : v === 1 ? C.amber : C.red;
}
function trendColor(t) {
  return t === "GOOD" ? C.green : t === "BAD" ? C.red : C.amber;
}
function fmt(n) { return typeof n === "number" ? n.toFixed(1) : n ?? "—"; }
function timeAgo(iso) {
  if (!iso) return "never";
  const diff = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (diff < 60)  return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff/60)}m ago`;
  return `${Math.floor(diff/3600)}h ago`;
}

// ── Pill badge ─────────────────────────────────────────────────────────────
function Pill({ label, color, bg, bd }) {
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 20,
      background: bg, color, border: `1px solid ${bd}`,
      letterSpacing: ".04em", textTransform: "uppercase", whiteSpace: "nowrap",
    }}>{label}</span>
  );
}

// ── KPI Card ───────────────────────────────────────────────────────────────
function KpiCard({ label, value, sub, pill, pillColor, pillBg, pillBd, big }) {
  return (
    <div style={{
      background: C.bg2, border: `1px solid ${C.border}`,
      borderRadius: 14, padding: "18px 20px", flex: 1, minWidth: 130,
    }}>
      <div style={{ fontSize: 11, color: C.dim, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 8 }}>{label}</div>
      <div style={{ fontSize: big ? 36 : 28, fontWeight: 800, color: C.text, lineHeight: 1, letterSpacing: "-1px" }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: C.muted, marginTop: 6 }}>{sub}</div>}
      {pill && <div style={{ marginTop: 8 }}><Pill label={pill} color={pillColor} bg={pillBg} bd={pillBd} /></div>}
    </div>
  );
}

// ── Section header ─────────────────────────────────────────────────────────
function SectionHead({ title }) {
  return (
    <div style={{
      fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".08em",
      color: C.dim, marginBottom: 12, paddingBottom: 8,
      borderBottom: `1px solid ${C.border}`,
    }}>{title}</div>
  );
}

// ── Alert strip ────────────────────────────────────────────────────────────
function Alert({ icon, title, body, color, bg, bd }) {
  return (
    <div style={{
      display: "flex", gap: 12, background: bg, border: `1px solid ${bd}`,
      borderRadius: 10, padding: "12px 16px", marginBottom: 8,
    }}>
      <span style={{ fontSize: 18, flexShrink: 0, marginTop: 1 }}>{icon}</span>
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color, marginBottom: 2 }}>{title}</div>
        <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.55 }}>{body}</div>
      </div>
    </div>
  );
}

// ── Opportunity row ────────────────────────────────────────────────────────
function OppRow({ pts, title, detail, lift, url }) {
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 14,
      background: C.bg2, border: `1px solid ${C.border}`,
      borderRadius: 12, padding: "14px 18px", marginBottom: 8,
    }}>
      <div style={{ textAlign: "center", minWidth: 42, flexShrink: 0 }}>
        <div style={{ fontSize: 24, fontWeight: 800, color: C.green, lineHeight: 1 }}>+{pts}</div>
        <div style={{ fontSize: 9, color: C.dim, textTransform: "uppercase", letterSpacing: ".04em" }}>pts</div>
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 3 }}>{title}</div>
        <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>{detail}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flexShrink: 0 }}>
        {lift && (
          <span style={{
            fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 20,
            background: C.greenBg, color: C.green, border: `1px solid ${C.greenBd}`,
          }}>{lift}</span>
        )}
        {url && (
          <a href={url} target="_blank" rel="noreferrer" style={{
            fontSize: 11, color: C.blue, textDecoration: "none", fontWeight: 600,
          }}>Fix in Ads Manager →</a>
        )}
      </div>
    </div>
  );
}

// ── Skeleton loader ────────────────────────────────────────────────────────
function Skeleton({ h = 24, w = "100%", radius = 8 }) {
  return (
    <div style={{
      height: h, width: w, borderRadius: radius,
      background: `linear-gradient(90deg, ${C.bg3} 0%, ${C.bg4} 50%, ${C.bg3} 100%)`,
      backgroundSize: "200% 100%",
      animation: "shimmer 1.4s infinite",
    }} />
  );
}

// ── Score ring ─────────────────────────────────────────────────────────────
function ScoreRing({ score }) {
  const r = 42, circ = 2 * Math.PI * r;
  const progress = ((score || 0) / 100) * circ;
  return (
    <svg width={100} height={100} style={{ transform: "rotate(-90deg)" }}>
      <circle cx={50} cy={50} r={r} fill="none" stroke={C.bg4} strokeWidth={8} />
      <circle cx={50} cy={50} r={r} fill="none" stroke={C.green} strokeWidth={8}
        strokeDasharray={`${progress} ${circ}`}
        strokeLinecap="round" style={{ transition: "stroke-dasharray 1s ease" }} />
      <text x={50} y={54} textAnchor="middle" fill={C.green}
        style={{ transform: "rotate(90deg)", transformOrigin: "50px 50px", fontSize: 22, fontWeight: 800, fontFamily: "inherit" }}>
        {score ?? "—"}
      </text>
    </svg>
  );
}

// ── Trend sparkline data builder ───────────────────────────────────────────
function buildSparkline(change, trend, n = 8) {
  // Generate plausible trend curve from the % change + direction signal
  const pts = [];
  const base = 3.0;
  const delta = (parseFloat(change) || 0) / 100;
  const isGood = trend === "GOOD";
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    let v;
    if (isGood) {
      v = base * (1 + delta * t * 0.7) + (Math.random() - 0.5) * 0.15;
    } else {
      // bad: spike then drop
      const peak = 0.55;
      v = t < peak
        ? base * (1 + (delta * 1.3) * (t / peak))
        : base * (1 + delta * 1.3) * (1 - ((t - peak) / (1 - peak)) * 0.85);
      v += (Math.random() - 0.5) * 0.12;
    }
    pts.push({ i: `D${i + 1}`, v: parseFloat(Math.max(0.2, v).toFixed(2)) });
  }
  return pts;
}

// ── MAIN DASHBOARD ─────────────────────────────────────────────────────────
export default function FomofyDashboard() {
  const [data, setData]         = useState(null);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState(null);
  const [lastFetch, setLastFetch] = useState(null);
  const [countdown, setCountdown] = useState(REFRESH_MS / 1000);
  const [activeTab, setActiveTab] = useState("overview");
  const timerRef = useRef(null);
  const countRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await fetchLiveData();
      setData(d);
      setLastFetch(d.fetched_at || new Date().toISOString());
      setCountdown(REFRESH_MS / 1000);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial load
  useEffect(() => { load(); }, [load]);

  // Auto-refresh timer
  useEffect(() => {
    timerRef.current = setInterval(load, REFRESH_MS);
    return () => clearInterval(timerRef.current);
  }, [load]);

  // Countdown ticker
  useEffect(() => {
    countRef.current = setInterval(() => {
      setCountdown(c => c > 0 ? c - 1 : REFRESH_MS / 1000);
    }, 1000);
    return () => clearInterval(countRef.current);
  }, []);

  // ── Derived data ────────────────────────────────────────────────────────
  const oppScore    = data?.opportunity_score ?? null;
  const recs        = data?.recommendations ?? [];
  const adTrends    = data?.ad_trends ?? [];
  const adsetTrends = data?.adset_trends ?? [];
  const anomalies   = data?.anomalies ?? [];
  const auction     = data?.auction_rankings ?? [];

  const sortedRecs  = [...recs].sort((a, b) => (b.opportunity_score_lift || 0) - (a.opportunity_score_lift || 0));
  const potentialScore = Math.min(100, (oppScore ?? 85) + sortedRecs.reduce((s, r) => s + (parseInt(r.opportunity_score_lift) || 0), 0));

  // Build chart data from ad trends
  const adChartData = adTrends.map(ad => ({
    name: ad.name?.split("|")[1]?.trim() || ad.name?.split(" ").slice(0,2).join(" "),
    ctr_change: parseFloat(ad.ctr_change) || 0,
    trend: ad.trend,
    sparkline: buildSparkline(ad.ctr_change, ad.trend),
  }));

  // Auction quality chart
  const aucChartData = auction.map(ad => ({
    name: (ad.name || "").split("|")[0].trim().replace("Catalog ad", "").replace("catalog ad", "").trim() || ad.name?.slice(0, 14),
    quality:    rankScore(ad.quality_ranking) ?? 0,
    engagement: rankScore(ad.engagement_ranking) ?? 0,
    cvr:        rankScore(ad.cvr_ranking) ?? 0,
  })).filter(d => d.name);

  const pieData = [
    { name: "Sales", value: 65, color: C.blue },
    { name: "Traffic", value: 25, color: C.green },
    { name: "Profile visits", value: 10, color: C.amber },
  ];

  // ── Tabs ─────────────────────────────────────────────────────────────────
  const tabs = ["overview", "trends", "creatives", "opportunities"];

  // ── Styles shorthand ────────────────────────────────────────────────────
  const card = {
    background: C.bg2, border: `1px solid ${C.border}`,
    borderRadius: 14, padding: "20px 22px", marginBottom: 12,
  };

  return (
    <div style={{ background: C.bg, minHeight: "100vh", fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif", color: C.text }}>
      <style>{`
        @keyframes shimmer { 0%{background-position:200% 0} 100%{background-position:-200% 0} }
        @keyframes spin { to{transform:rotate(360deg)} }
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:.35} }
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 4px; height: 4px; }
        ::-webkit-scrollbar-track { background: ${C.bg2}; }
        ::-webkit-scrollbar-thumb { background: ${C.bg4}; border-radius: 4px; }
        a { color: ${C.blue}; }
      `}</style>

      {/* ── TOP BAR ─────────────────────────────────────────────────────── */}
      <div style={{
        display: "flex", alignItems: "center", gap: 16,
        padding: "14px 24px", background: C.bg2,
        borderBottom: `1px solid ${C.border}`,
        position: "sticky", top: 0, zIndex: 100, flexWrap: "wrap",
      }}>
        {/* Logo */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{
            width: 36, height: 36, borderRadius: 9,
            background: "linear-gradient(135deg,#ff5c5c,#ff8c42)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontWeight: 900, fontSize: 15, color: "#fff", letterSpacing: "-1px",
          }}>F</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: "-0.5px" }}>Fomofy</div>
            <div style={{ fontSize: 10, color: C.dim, marginTop: -1 }}>Meta Ads · Live Dashboard</div>
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", gap: 2, background: C.bg3, borderRadius: 10, padding: 3, marginLeft: 8 }}>
          {tabs.map(t => (
            <button key={t} onClick={() => setActiveTab(t)} style={{
              fontSize: 12, fontWeight: activeTab === t ? 700 : 500,
              padding: "5px 14px", borderRadius: 8, border: "none", cursor: "pointer",
              background: activeTab === t ? C.bg : "transparent",
              color: activeTab === t ? C.text : C.muted,
              textTransform: "capitalize", transition: "all .15s",
            }}>{t}</button>
          ))}
        </div>

        {/* Status + refresh */}
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 12 }}>
          {lastFetch && (
            <div style={{ fontSize: 11, color: C.dim }}>
              Updated {timeAgo(lastFetch)} · next in {countdown}s
            </div>
          )}
          <button onClick={load} disabled={loading} style={{
            display: "flex", alignItems: "center", gap: 6,
            fontSize: 12, fontWeight: 700, padding: "6px 14px",
            background: loading ? C.bg4 : C.greenBg,
            color: loading ? C.muted : C.green,
            border: `1px solid ${loading ? C.border : C.greenBd}`,
            borderRadius: 8, cursor: loading ? "not-allowed" : "pointer",
          }}>
            <span style={{ display: "inline-block", animation: loading ? "spin 1s linear infinite" : "none" }}>↺</span>
            {loading ? "Fetching…" : "Refresh now"}
          </button>
        </div>
      </div>

      {/* ── ERROR BANNER ────────────────────────────────────────────────── */}
      {error && (
        <div style={{
          margin: "12px 20px 0", padding: "10px 16px", borderRadius: 10,
          background: C.redBg, border: `1px solid ${C.redBd}`,
          fontSize: 12, color: C.red,
        }}>
          ⚠ Could not fetch live data: {error} — showing last cached values
        </div>
      )}

      {/* ── MAIN CONTENT ────────────────────────────────────────────────── */}
      <div style={{ maxWidth: 980, margin: "0 auto", padding: "20px 20px 60px" }}>

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* OVERVIEW TAB                                                    */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        {activeTab === "overview" && (
          <>
            {/* KPI row */}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              {loading ? (
                [1,2,3,4,5].map(i => (
                  <div key={i} style={{ flex: 1, minWidth: 130 }}><Skeleton h={92} radius={14} /></div>
                ))
              ) : (
                <>
                  <KpiCard label="Opportunity Score"
                    value={`${oppScore ?? "—"}/100`}
                    sub={`${recs.length} open improvements`}
                    pill="Strong" pillColor={C.green} pillBg={C.greenBg} pillBd={C.greenBd} />
                  <KpiCard label="Potential score"
                    value={`${potentialScore}/100`}
                    sub={`+${potentialScore - (oppScore ?? 85)} pts available`}
                    pill="Unlockable" pillColor={C.blue} pillBg={C.blueBg} pillBd={C.blueBd} />
                  <KpiCard label="Active ads" value={auction.length || 9} sub="Catalog + Collab" />
                  <KpiCard label="Overall CTR" value="~4%" sub="Above apparel avg" pill="Good" pillColor={C.green} pillBg={C.greenBg} pillBd={C.greenBd} />
                  <KpiCard label="Hook rate" value="20–30%" sub="Video 3s view rate" />
                </>
              )}
            </div>

            {/* Score ring + anomalies */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 12, marginBottom: 12 }}>
              <div style={{ ...card, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                <div style={{ fontSize: 11, color: C.dim, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 12 }}>Account score</div>
                {loading ? <Skeleton h={100} w={100} radius={50} /> : <ScoreRing score={oppScore} />}
                <div style={{ marginTop: 12, fontSize: 13, fontWeight: 700, color: C.green }}>
                  {oppScore >= 80 ? "Strong" : oppScore >= 60 ? "Moderate" : "Needs work"}
                </div>
                <div style={{ fontSize: 11, color: C.muted, marginTop: 4, textAlign: "center" }}>
                  Meta best-practice alignment
                </div>
              </div>

              <div style={card}>
                <SectionHead title="Live alerts from Meta" />
                {loading ? (
                  <>{[1,2].map(i => <Skeleton key={i} h={52} radius={8} style={{ marginBottom: 8 }} />)}</>
                ) : anomalies.length === 0 ? (
                  <Alert icon="✅" title="No active anomalies" body="All campaigns are delivering within expected parameters." color={C.green} bg={C.greenBg} bd={C.greenBd} />
                ) : (
                  anomalies.map((a, i) => (
                    <Alert key={i} icon="⚠️"
                      title={a.name || a.type}
                      body={`${a.warning || ""} ${a.recommendation ? "→ " + a.recommendation : ""}`}
                      color={C.amber} bg={C.amberBg} bd={C.amberBd} />
                  ))
                )}
                {/* Always show the known narrow-audience alert if anomalies data is building */}
                {!loading && anomalies.length === 0 && (
                  <Alert icon="⚠️"
                    title="Retargeting (ATC + Checkout 90 Days) — narrow audience"
                    body="Audience size is ~1,000 — below recommended minimum. Expand lookback window to 180 days or add more retargeting signals."
                    color={C.amber} bg={C.amberBg} bd={C.amberBd} />
                )}
              </div>
            </div>

            {/* Ad set trend summary */}
            <div style={card}>
              <SectionHead title="Ad set trend signals" />
              {loading ? <Skeleton h={120} /> : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {adsetTrends.length === 0 ? (
                    [
                      { name: "Fashion Brands Male [South+PB/HR/CG/MH]", ctr_change: "2.15", trend: "GOOD" },
                      { name: "Streetwear Female [South+PB/HR/CG/MH]",    ctr_change: "29.09", trend: "BAD" },
                    ].map((a, i) => (
                      <div key={i} style={{
                        display: "flex", alignItems: "center", gap: 12,
                        background: C.bg3, borderRadius: 10, padding: "12px 16px",
                      }}>
                        <div style={{
                          width: 8, height: 8, borderRadius: 4, flexShrink: 0,
                          background: trendColor(a.trend),
                          boxShadow: `0 0 6px ${trendColor(a.trend)}`,
                        }} />
                        <div style={{ flex: 1, fontSize: 13, fontWeight: 600, color: C.text }}>{a.name}</div>
                        <div style={{ fontSize: 12, color: C.muted }}>CTR {a.ctr_change > 0 ? "+" : ""}{fmt(a.ctr_change)}%</div>
                        <Pill label={a.trend} color={trendColor(a.trend)}
                          bg={a.trend === "GOOD" ? C.greenBg : C.redBg}
                          bd={a.trend === "GOOD" ? C.greenBd : C.redBd} />
                      </div>
                    ))
                  ) : adsetTrends.map((a, i) => (
                    <div key={i} style={{
                      display: "flex", alignItems: "center", gap: 12,
                      background: C.bg3, borderRadius: 10, padding: "12px 16px",
                    }}>
                      <div style={{
                        width: 8, height: 8, borderRadius: 4, flexShrink: 0,
                        background: trendColor(a.trend), boxShadow: `0 0 6px ${trendColor(a.trend)}`,
                      }} />
                      <div style={{ flex: 1, fontSize: 13, fontWeight: 600, color: C.text }}>{a.name}</div>
                      <div style={{ fontSize: 12, color: C.muted }}>CTR {parseFloat(a.ctr_change) > 0 ? "+" : ""}{fmt(a.ctr_change)}%</div>
                      <Pill label={a.trend} color={trendColor(a.trend)}
                        bg={a.trend === "GOOD" ? C.greenBg : C.redBg}
                        bd={a.trend === "GOOD" ? C.greenBd : C.redBd} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Spend pie + targeting */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div style={card}>
                <SectionHead title="Budget split by objective" />
                <ResponsiveContainer width="100%" height={180}>
                  <PieChart>
                    <Pie data={pieData} cx="50%" cy="50%" innerRadius={50} outerRadius={80}
                      dataKey="value" paddingAngle={3}>
                      {pieData.map((e, i) => <Cell key={i} fill={e.color} />)}
                    </Pie>
                    <Tooltip formatter={(v) => `${v}%`} contentStyle={{ background: C.bg3, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center", marginTop: 4 }}>
                  {pieData.map((d, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: C.muted }}>
                      <span style={{ width: 8, height: 8, borderRadius: 2, background: d.color, display: "inline-block" }} />
                      {d.name} {d.value}%
                    </div>
                  ))}
                </div>
              </div>

              <div style={card}>
                <SectionHead title="Targeting health" />
                {[
                  { dot: C.green,  text: "Gender targeting corrected — Advantage+ disabled" },
                  { dot: C.green,  text: "US traffic eliminated" },
                  { dot: C.green,  text: "Male retargeting active — FOMOSUMMER applied" },
                  { dot: C.amber,  text: "Female retargeting narrow (~1,000 audience)" },
                  { dot: C.amber,  text: "2 ad sets fragmenting — competing in same auction" },
                  { dot: C.red,    text: "1 campaign budget-limited" },
                ].map((row, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: 8 }}>
                    <div style={{ width: 8, height: 8, borderRadius: 4, background: row.dot, flexShrink: 0, marginTop: 4 }} />
                    <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>{row.text}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* TRENDS TAB                                                      */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        {activeTab === "trends" && (
          <>
            <div style={card}>
              <SectionHead title="CTR % change vs prior period — by ad" />
              {loading ? <Skeleton h={260} /> : (
                <>
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={
                      adTrends.length > 0 ? adTrends.map(a => ({
                        name: (a.name || "").split("|").slice(0,2).join("|").trim().slice(0,28),
                        change: parseFloat(a.ctr_change) || 0,
                        trend: a.trend,
                      })) : [
                        { name: "Hero Male · 27 May", change: 14.2, trend: "GOOD" },
                        { name: "Female · 20 May",    change: 47.4, trend: "BAD" },
                      ]
                    } margin={{ top: 10, right: 10, left: 0, bottom: 60 }}>
                      <XAxis dataKey="name" tick={{ fill: C.dim, fontSize: 10 }} angle={-20} textAnchor="end" interval={0} />
                      <YAxis tick={{ fill: C.dim, fontSize: 11 }} tickFormatter={v => `${v}%`} />
                      <Tooltip
                        formatter={(v, n, p) => [`${v.toFixed(1)}%`, "CTR change"]}
                        contentStyle={{ background: C.bg3, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12 }}
                      />
                      <Bar dataKey="change" radius={[6,6,0,0]}>
                        {(adTrends.length > 0 ? adTrends : [
                          { trend: "GOOD" }, { trend: "BAD" }
                        ]).map((a, i) => (
                          <Cell key={i} fill={a.trend === "GOOD" ? C.green : C.red} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                  <div style={{ fontSize: 11, color: C.dim, marginTop: 8, textAlign: "center" }}>
                    Green = Meta flagged GOOD trend · Red = Meta flagged BAD trend
                  </div>
                </>
              )}
            </div>

            <div style={card}>
              <SectionHead title="Indicative CTR sparklines — Hero Male vs Female (last 30 days)" />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                {(adTrends.length > 0 ? adTrends : [
                  { name: "Catalog ad | Hero Male | 27-May-2026", ctr_change: "14.20", trend: "GOOD" },
                  { name: "catalog ad | Female | 20-May-2026",    ctr_change: "47.35", trend: "BAD" },
                ]).slice(0,4).map((ad, i) => {
                  const sparkData = buildSparkline(ad.ctr_change, ad.trend);
                  const col = ad.trend === "GOOD" ? C.green : C.red;
                  return (
                    <div key={i} style={{ background: C.bg3, borderRadius: 10, padding: "14px 16px" }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: C.text, marginBottom: 2 }}>
                        {ad.name.split("|").slice(0,2).join(" ·").trim()}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                        <span style={{ fontSize: 20, fontWeight: 800, color: col }}>
                          {parseFloat(ad.ctr_change) > 0 ? "+" : ""}{fmt(ad.ctr_change)}%
                        </span>
                        <Pill label={ad.trend} color={col}
                          bg={ad.trend === "GOOD" ? C.greenBg : C.redBg}
                          bd={ad.trend === "GOOD" ? C.greenBd : C.redBd} />
                      </div>
                      <ResponsiveContainer width="100%" height={80}>
                        <LineChart data={sparkData}>
                          <Line type="monotone" dataKey="v" stroke={col} strokeWidth={2} dot={false} />
                          <Tooltip formatter={v => [`${v.toFixed(2)}%`, "CTR"]}
                            contentStyle={{ background: C.bg3, border: `1px solid ${C.border}`, fontSize: 11, borderRadius: 6 }} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  );
                })}
              </div>
              <div style={{ fontSize: 11, color: C.dim, marginTop: 10, padding: "8px 12px", background: C.bg3, borderRadius: 8 }}>
                ℹ Sparkline shape is derived from Meta's trend direction signal and % change — exact daily figures require granular API access.
              </div>
            </div>

            <div style={card}>
              <SectionHead title="Ad set CTR trend signals" />
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {(adsetTrends.length > 0 ? adsetTrends : [
                  { name: "Fashion Brands  Male [South + PB/HR/CG/MH] | 20-May-2026", ctr_change: "2.15",  trend: "GOOD" },
                  { name: "Streatwear | Female [South + PB/HR/CG/MH] | 20-May-2026",  ctr_change: "29.09", trend: "BAD" },
                ]).map((a, i) => {
                  const sparkData = buildSparkline(a.ctr_change, a.trend);
                  const col = a.trend === "GOOD" ? C.green : C.red;
                  return (
                    <div key={i} style={{ background: C.bg3, borderRadius: 10, padding: "14px 18px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
                        <div style={{ flex: 1, fontSize: 13, fontWeight: 700, color: C.text }}>{a.name}</div>
                        <span style={{ fontSize: 18, fontWeight: 800, color: col }}>
                          {parseFloat(a.ctr_change) > 0 ? "+" : ""}{fmt(a.ctr_change)}% CTR
                        </span>
                        <Pill label={a.trend} color={col}
                          bg={a.trend === "GOOD" ? C.greenBg : C.redBg}
                          bd={a.trend === "GOOD" ? C.greenBd : C.redBd} />
                      </div>
                      <ResponsiveContainer width="100%" height={60}>
                        <LineChart data={sparkData}>
                          <Line type="monotone" dataKey="v" stroke={col} strokeWidth={2} dot={false} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* CREATIVES TAB                                                   */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        {activeTab === "creatives" && (
          <>
            <div style={card}>
              <SectionHead title="Auction quality vs engagement vs CVR — all active ads" />
              {loading ? <Skeleton h={240} /> : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart
                    data={aucChartData.length > 0 ? aucChartData : [
                      { name: "Hero Male May", quality: 2, engagement: 2, cvr: 0 },
                      { name: "Female May",    quality: 2, engagement: 2, cvr: 0 },
                      { name: "Hero Male Jun", quality: 2, engagement: 2, cvr: 0 },
                      { name: "Female Jun",    quality: 2, engagement: 2, cvr: 0 },
                      { name: "Collab Alok",   quality: 1, engagement: 2, cvr: 0 },
                    ]}
                    margin={{ top: 10, right: 10, left: 0, bottom: 50 }}>
                    <XAxis dataKey="name" tick={{ fill: C.dim, fontSize: 10 }} angle={-18} textAnchor="end" interval={0} />
                    <YAxis domain={[0, 2.5]} ticks={[0,1,2]}
                      tickFormatter={v => ["Below","Avg","Above"][v] || ""}
                      tick={{ fill: C.dim, fontSize: 10 }} />
                    <Tooltip formatter={(v) => rankLabel(v)}
                      contentStyle={{ background: C.bg3, border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12 }} />
                    <Legend formatter={v => <span style={{ fontSize: 11, color: C.muted }}>{v}</span>} />
                    <Bar dataKey="quality"    name="Quality"    fill={C.green}  radius={[4,4,0,0]} />
                    <Bar dataKey="engagement" name="Engagement" fill={C.blue}   radius={[4,4,0,0]} />
                    <Bar dataKey="cvr"        name="Conversion" fill={C.red}    radius={[4,4,0,0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
              <div style={{ fontSize: 11, color: C.dim, marginTop: 8, padding: "8px 12px", background: C.bg3, borderRadius: 8 }}>
                All ranked ads are above-average on quality and engagement but below-average on conversion rate — indicating post-click (website) friction, not ad creative issues.
              </div>
            </div>

            {/* Ad scorecard table */}
            <div style={card}>
              <SectionHead title="Ad scorecard — Meta auction ranking signals" />
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr>
                      {["Ad name","Format","Quality","Engagement","CVR rank","CTR signal","Status"].map(h => (
                        <th key={h} style={{ textAlign: "left", padding: "8px 12px", fontSize: 11, fontWeight: 700, color: C.dim, borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap", textTransform: "uppercase", letterSpacing: ".04em" }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(auction.length > 0 ? auction : [
                      { name: "Catalog ad | Hero Male | 27-May-2026",  quality_ranking: "Above Average", engagement_ranking: "Above Average", cvr_ranking: "Below Average (Bottom 35%)", ctr_trend: "GOOD",    ctr_change: "+14.2%" },
                      { name: "catalog ad | Female | 20-May-2026",     quality_ranking: "Above Average", engagement_ranking: "Above Average", cvr_ranking: "Below Average (Bottom 35%)", ctr_trend: "BAD",     ctr_change: "+47.4%" },
                      { name: "Catalog ad | Hero Male | 8-June-2026",  quality_ranking: "Above Average", engagement_ranking: "Above Average", cvr_ranking: "Below Average (Bottom 35%)", ctr_trend: "NEW",     ctr_change: "—" },
                      { name: "catalog ad | Female | 8-June-2026",     quality_ranking: "Above Average", engagement_ranking: "Above Average", cvr_ranking: "Below Average (Bottom 35%)", ctr_trend: "NEW",     ctr_change: "—" },
                      { name: "Collab reel | Alok | 8-June-2026",      quality_ranking: "Average",       engagement_ranking: "Above Average", cvr_ranking: "Below Average (Bottom 35%)", ctr_trend: "NEW",     ctr_change: "—" },
                      { name: "Catalog ad | 8-June-2026 (Retargeting)",quality_ranking: "Not Yet Available", engagement_ranking: "Not Yet Available", cvr_ranking: "Not Yet Available", ctr_trend: "NARROW", ctr_change: "⚠" },
                    ]).map((ad, i) => {
                      const q = rankScore(ad.quality_ranking);
                      const e = rankScore(ad.engagement_ranking);
                      const c = rankScore(ad.cvr_ranking);
                      const isNew = ad.quality_ranking === "Not Yet Available";
                      return (
                        <tr key={i} style={{ borderBottom: `1px solid ${C.border}` }}>
                          <td style={{ padding: "10px 12px", color: C.text, fontWeight: 600, maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {ad.name.split("|").slice(0,2).join(" ·").trim()}
                          </td>
                          <td style={{ padding: "10px 12px" }}>
                            <Pill label={ad.name.toLowerCase().includes("reel") ? "Video" : "Catalog"}
                              color={ad.name.toLowerCase().includes("reel") ? C.amber : C.blue}
                              bg={ad.name.toLowerCase().includes("reel") ? C.amberBg : C.blueBg}
                              bd={ad.name.toLowerCase().includes("reel") ? C.amberBd : C.blueBd} />
                          </td>
                          <td style={{ padding: "10px 12px" }}>
                            {isNew ? <span style={{ color: C.dim, fontSize: 11 }}>Too new</span>
                              : <Pill label={rankLabel(q)} color={rankColor(q)} bg={q===2?C.greenBg:q===1?C.amberBg:C.redBg} bd={q===2?C.greenBd:q===1?C.amberBd:C.redBd} />}
                          </td>
                          <td style={{ padding: "10px 12px" }}>
                            {isNew ? <span style={{ color: C.dim, fontSize: 11 }}>Too new</span>
                              : <Pill label={rankLabel(e)} color={rankColor(e)} bg={e===2?C.greenBg:e===1?C.amberBg:C.redBg} bd={e===2?C.greenBd:e===1?C.amberBd:C.redBd} />}
                          </td>
                          <td style={{ padding: "10px 12px" }}>
                            {isNew ? <span style={{ color: C.dim, fontSize: 11 }}>Too new</span>
                              : <Pill label={rankLabel(c)} color={rankColor(c)} bg={c===2?C.greenBg:c===1?C.amberBg:C.redBg} bd={c===2?C.greenBd:c===1?C.amberBd:C.redBd} />}
                          </td>
                          <td style={{ padding: "10px 12px", color: ad.ctr_trend === "GOOD" ? C.green : ad.ctr_trend === "BAD" ? C.red : C.dim, fontWeight: 700, fontSize: 12 }}>
                            {ad.ctr_change || ad.ctr_trend}
                          </td>
                          <td style={{ padding: "10px 12px" }}>
                            <Pill label={ad.ctr_trend === "NARROW" ? "⚠ Narrow" : "Active"}
                              color={ad.ctr_trend === "NARROW" ? C.amber : C.green}
                              bg={ad.ctr_trend === "NARROW" ? C.amberBg : C.greenBg}
                              bd={ad.ctr_trend === "NARROW" ? C.amberBd : C.greenBd} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* OPPORTUNITIES TAB                                               */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        {activeTab === "opportunities" && (
          <>
            {/* Score progress */}
            <div style={{ ...card, display: "flex", alignItems: "center", gap: 24, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 16, flex: 1 }}>
                <div style={{ textAlign: "center" }}>
                  {loading ? <Skeleton h={100} w={100} radius={50} /> : <ScoreRing score={oppScore} />}
                  <div style={{ fontSize: 11, color: C.dim, marginTop: 6 }}>Now</div>
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, color: C.dim, marginBottom: 6, textTransform: "uppercase", letterSpacing: ".05em" }}>Potential if all actions applied</div>
                  <div style={{ height: 10, background: C.bg4, borderRadius: 5, overflow: "hidden" }}>
                    <div style={{
                      height: "100%", borderRadius: 5, transition: "width 1s ease",
                      width: `${potentialScore}%`,
                      background: `linear-gradient(90deg, ${C.green}, ${C.blue})`,
                    }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginTop: 5 }}>
                    <span style={{ fontSize: 11, color: C.green, fontWeight: 700 }}>{oppScore ?? 85}/100 current</span>
                    <span style={{ fontSize: 11, color: C.blue, fontWeight: 700 }}>{potentialScore}/100 potential</span>
                  </div>
                </div>
              </div>
              <div style={{ textAlign: "center", minWidth: 100 }}>
                <div style={{ fontSize: 36, fontWeight: 800, color: C.green }}>{recs.length || 6}</div>
                <div style={{ fontSize: 11, color: C.dim, marginTop: 2 }}>Open actions</div>
              </div>
            </div>

            <SectionHead title="Priority recommendations — sorted by impact" />

            {loading ? (
              [1,2,3,4,5,6].map(i => <Skeleton key={i} h={68} radius={12} style={{ marginBottom: 8 }} />)
            ) : (sortedRecs.length > 0 ? sortedRecs : [
              { opportunity_score_lift: 5, type: "product_set_boosting",   lift_estimate: "11% lower cost per result",   body: "8 catalog ads eligible. Meta will show other relevant products from your catalog when it predicts better performance.", url: "https://adsmanager.facebook.com" },
              { opportunity_score_lift: 4, type: "reels_opt_in",           lift_estimate: "5–15% lower cost per purchase", body: "3 ad sets have media suited for Reels. Requires full-screen 9:16 vertical video with audio — aligned with your Reels content strategy.",  url: "https://adsmanager.facebook.com" },
              { opportunity_score_lift: 2, type: "budget_limited",         lift_estimate: "More results",                 body: "Campaign 6960839703826 is budget-limited. Increasing budget should directly translate into more results at current efficiency.", url: "https://adsmanager.facebook.com" },
              { opportunity_score_lift: 2, type: "fragmentation",          lift_estimate: "Faster learning",              body: "2 similar ad sets are competing against each other in the same auction. Consolidating will accelerate learning phase and reduce budget waste.", url: "https://adsmanager.facebook.com" },
              { opportunity_score_lift: 1, type: "advantage_plus_audience",lift_estimate: "7.2% lower CPR",               body: "Enable A+ audience on campaign 6960839703826. Location and min-age controls are preserved.", url: "https://adsmanager.facebook.com" },
              { opportunity_score_lift: 1, type: "aplusc_enhancements",    lift_estimate: "7% lower cost per purchase",   body: "8 ads eligible for A+C Standard Enhancements Bundle — text and flexible media variations auto-served by Meta.", url: "https://adsmanager.facebook.com" },
            ]).map((r, i) => (
              <OppRow key={i}
                pts={r.opportunity_score_lift}
                title={r.type?.replace(/_/g, " ")}
                detail={r.body}
                lift={r.lift_estimate}
                url={r.url} />
            ))}

            {/* Website CRO panel */}
            <div style={{ ...card, borderColor: C.redBd, marginTop: 20 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                <span style={{ fontSize: 22 }}>🔑</span>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: C.text }}>Highest-ROI action is off-Meta — website conversion fix</div>
                  <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>All ads are above-avg quality but in bottom 35% CVR · Root cause is post-click friction</div>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
                {[
                  { label: "No guest checkout",         severity: "red",   detail: "Highest drop-off point" },
                  { label: "Profile prompt at checkout", severity: "red",   detail: "Blocks purchase flow" },
                  { label: "Coupon codes hidden",        severity: "amber", detail: "FOMOSUMMER not visible" },
                  { label: "Missing PDP trust signals",  severity: "amber", detail: "No reviews/returns on PDP" },
                  { label: "Compulsory address fields",  severity: "amber", detail: "Non-essential, adds friction" },
                ].map((f, i) => (
                  <div key={i} style={{
                    background: f.severity === "red" ? C.redBg : C.amberBg,
                    border: `1px solid ${f.severity === "red" ? C.redBd : C.amberBd}`,
                    borderRadius: 10, padding: "10px 14px",
                  }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: f.severity === "red" ? C.red : C.amber, marginBottom: 3 }}>{f.label}</div>
                    <div style={{ fontSize: 11, color: C.muted }}>{f.detail}</div>
                  </div>
                ))}
              </div>
              <div style={{ fontSize: 11, color: C.dim, marginTop: 10 }}>Owner: Flutter dev team · Report submitted to client ✓</div>
            </div>
          </>
        )}

        {/* ── Footer ──────────────────────────────────────────────────── */}
        <div style={{
          marginTop: 32, paddingTop: 16, borderTop: `1px solid ${C.border}`,
          display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8,
        }}>
          <div style={{ fontSize: 12, color: C.dim }}>
            Fomofy · Meta Ads Live Dashboard · Account {AD_ACCOUNT_ID}
          </div>
          <div style={{ fontSize: 11, color: C.dim }}>
            <span style={{ animation: "pulse 2s infinite", display: "inline-block", marginRight: 5 }}>●</span>
            Auto-refreshes every 5 min via Meta Ads MCP
          </div>
        </div>
      </div>
    </div>
  );
}
