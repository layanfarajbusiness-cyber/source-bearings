export const HTML_REPORT_STYLES = `
:root {
  color-scheme: light;
  --bg: #f6f7fb;
  --panel: #ffffff;
  --text: #172033;
  --muted: #667085;
  --border: #d9deea;
  --soft: #eef2f8;
  --critical: #b42318;
  --critical-soft: #fff1f0;
  --warning: #b54708;
  --warning-soft: #fff7ed;
  --info: #175cd3;
  --info-soft: #eff8ff;
  --good: #067647;
  --shadow: 0 12px 34px rgba(20, 32, 54, 0.08);
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family:
    Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
    "Segoe UI", sans-serif;
  line-height: 1.5;
}

.page {
  width: min(1180px, calc(100% - 32px));
  margin: 0 auto;
  padding: 36px 0 64px;
}

.hero {
  display: flex;
  justify-content: space-between;
  gap: 24px;
  align-items: stretch;
  margin-bottom: 24px;
}

.eyebrow {
  margin: 0 0 8px;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  font-weight: 700;
  color: var(--info);
  font-size: 12px;
}

h1,
h2,
h3,
p {
  margin-top: 0;
}

h1 {
  margin-bottom: 10px;
  font-size: clamp(32px, 5vw, 56px);
  line-height: 1;
}

h2 {
  margin-bottom: 0;
  font-size: 22px;
}

h3 {
  margin-bottom: 8px;
}

.muted {
  color: var(--muted);
}

.score-card {
  min-width: 220px;
  padding: 24px;
  border-radius: 24px;
  background: var(--panel);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  display: grid;
  align-content: center;
  text-align: center;
}

.score {
  font-size: 64px;
  line-height: 0.9;
  font-weight: 800;
}

.score-label {
  color: var(--muted);
  margin-bottom: 10px;
}

.grade-a .score {
  color: var(--good);
}

.grade-b .score,
.grade-c .score {
  color: var(--info);
}

.grade-d .score {
  color: var(--warning);
}

.grade-f .score {
  color: var(--critical);
}

.grid {
  display: grid;
  gap: 14px;
  margin-bottom: 18px;
}

.grid.four {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.grid.three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.metric,
.panel {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 18px;
  box-shadow: var(--shadow);
}

.metric {
  padding: 18px;
}

.metric span {
  display: block;
  color: var(--muted);
  font-size: 13px;
}

.metric strong {
  display: block;
  font-size: 30px;
  margin-top: 4px;
}

.severity-critical {
  background: var(--critical-soft);
}

.severity-warning {
  background: var(--warning-soft);
}

.severity-info {
  background: var(--info-soft);
}

.panel {
  padding: 22px;
  margin-top: 18px;
}

.panel-heading {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  align-items: end;
  margin-bottom: 16px;
}

table {
  width: 100%;
  border-collapse: collapse;
  overflow: hidden;
}

th,
td {
  padding: 11px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}

th {
  color: var(--muted);
  font-size: 13px;
  font-weight: 700;
}

.numeric {
  text-align: right;
}

.bar {
  height: 10px;
  background: var(--soft);
  border-radius: 999px;
  overflow: hidden;
}

.bar span {
  display: block;
  height: 100%;
  background: var(--info);
  border-radius: inherit;
}

.recommendations {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 12px;
}

.recommendations li {
  display: flex;
  gap: 14px;
  padding: 16px;
  background: var(--soft);
  border-radius: 16px;
}

.recommendation-rank {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  background: var(--text);
  color: white;
  font-weight: 800;
  flex: 0 0 auto;
}

.finding-list,
.group-list {
  display: grid;
  gap: 14px;
}

.finding,
.group-card {
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: #fff;
}

.finding-header {
  display: flex;
  justify-content: space-between;
  gap: 18px;
}

.rule,
.location {
  color: var(--muted);
  font-family:
    "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 13px;
}

.badges,
.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.badge,
.tag-list span {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  padding: 4px 9px;
  background: var(--soft);
  color: var(--text);
  font-size: 12px;
  font-weight: 700;
}

.badge.critical {
  background: var(--critical);
  color: white;
}

.badge.warning {
  background: var(--warning);
  color: white;
}

.badge.info {
  background: var(--info);
  color: white;
}

.finding-section {
  margin-top: 14px;
}

.evidence {
  margin: 8px 0 0;
  padding-left: 22px;
}

.empty {
  padding: 16px;
  background: var(--soft);
  border-radius: 14px;
  color: var(--muted);
}

@media (max-width: 820px) {
  .hero,
  .panel-heading,
  .finding-header {
    flex-direction: column;
  }

  .grid.four,
  .grid.three {
    grid-template-columns: 1fr;
  }

  .score-card {
    min-width: 0;
  }
}
`;
