import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, HeartPulse, Thermometer } from 'lucide-react';
import { day, displayFact, shortDate, units, type Citation, type EvidenceRecord } from './model';
import { axis, period, readings, type Metric, type Point } from './trends';

const metrics = [
  { key: 'temperature_c', label: '体温', icon: Thermometer },
  { key: 'pulse_bpm', label: '静息心率', icon: HeartPulse },
] as const;
const format = (value: number, metric: Metric) => metric === 'temperature_c' ? value.toFixed(1) : String(value);

function Series({ points, metric, inspect }: { points: Point[]; metric: Metric; inspect: (c: Citation) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  const gradient = useId();
  useEffect(() => {
    const resize = new ResizeObserver(entries => {
      const w = Math.round(entries[0].contentRect.width);
      if (w) setWidth(w);
    });
    if (container.current) resize.observe(container.current);
    return () => resize.disconnect();
  }, []);

  const left = 43, right = width - 21, top = 18, baseline = 170;
  const { ticks, ratio } = axis(points, metric);
  const first = points[0].position, last = points.at(-1)!.position;
  const x = (i: number) => last === first ? (left + right) / 2
    : left + (right - left) * (points[i].position - first) / (last - first);
  const y = (value: number) => baseline - ratio(value) * (baseline - top);
  const index = Math.min(hover ?? points.length - 1, points.length - 1);
  const current = points[index];
  const currentY = y(current.value), currentX = x(index);
  const groups: { start: number; end: number; path: string }[] = [];
  const labels = new Set<number>();
  let previousLabel = -Infinity;
  points.forEach((p, i) => {
    if (!i || i === points.length - 1 || (x(i) - previousLabel >= 54 && x(points.length - 1) - x(i) >= 54)) {
      labels.add(i);
      previousLabel = x(i);
    }
    const prev = groups.at(-1);
    if (!i || !prev || points[i - 1].position + 1 !== p.position) {
      groups.push({ start: i, end: i, path: `M${x(i)} ${y(p.value)}` });
    } else {
      // Bounded Bezier segments never overshoot either recorded endpoint.
      const offset = (x(i) - x(i - 1)) * 0.38;
      prev.end = i;
      prev.path += ` C${x(i - 1) + offset} ${y(points[i - 1].value)} ${x(i) - offset} ${y(p.value)} ${x(i)} ${y(p.value)}`;
    }
  });
  const nearest = (event: React.MouseEvent) => {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    return points.reduce((best, _, i) => Math.abs(at - x(i)) < Math.abs(at - x(best)) ? i : best, 0);
  };
  const marker = `${day(current.record.at)} · ${displayFact(current.fact)}`;
  return <>
    <div className="a-reading">
      <strong>{format(current.value, metric)}</strong><span>{units[metric]}</span>
      <button type="button" onClick={() => inspect(current)} title="打开测量记录">
        {hover === null ? '最新' : '选中'} · {shortDate(current.record.at)}
        {current.record.precision === 'minute' && ` ${current.record.at.slice(11, 16)}`}
        <ArrowUpRight size={14} />
      </button>
    </div>
    <div ref={container} className="a-plot" role="slider" aria-label={`按日期查看${current.fact.label}，按回车打开记录`}
      tabIndex={0} aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={index + 1} aria-valuetext={marker}
      onPointerMove={e => { if (e.pointerType === 'mouse') setHover(nearest(e)); }}
      onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
      onClick={e => inspect(points[nearest(e)])}
      onKeyDown={e => {
        const next = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1,
          Home: 0, End: points.length - 1 }[e.key];
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inspect(current); }
        if (next !== undefined) { e.preventDefault(); setHover(Math.max(0, Math.min(next, points.length - 1))); }
      }}>
      <svg aria-hidden="true" width="100%" height="206" viewBox={`0 0 ${width} 206`}>
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
            <stop offset="0" stopColor="currentColor" stopOpacity=".21" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
          </linearGradient>
        </defs>
        {ticks.map(n => <g key={n}>
          <text x="29" y={y(n) + 4} textAnchor="end">{format(n, metric)}</text>
          <line x1={left} x2={right} y1={y(n)} y2={y(n)} stroke="#dee5f0" strokeDasharray="4 4" />
        </g>)}
        {groups.map(g => <g key={g.start}>
          <path d={`${g.path} L${x(g.end)} ${baseline} L${x(g.start)} ${baseline} Z`} fill={`url(#${gradient})`} />
          <path d={g.path} fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
        </g>)}
        {points.map((p, i) => <g key={p.record.id}>
          {labels.has(i) && <text x={x(i)} y="197" textAnchor="middle">{shortDate(p.record.at)}</text>}
          {(points.length < width / 9 || labels.has(i) || i === index) &&
            <circle cx={x(i)} cy={y(p.value)} r="3.2" fill="white" stroke="currentColor" strokeWidth="2" />}
        </g>)}
        <line x1={currentX} x2={currentX} y1={top} y2={baseline} stroke="currentColor" strokeOpacity=".5" strokeDasharray="4 3" />
        <circle cx={currentX} cy={currentY} r="11" fill="currentColor" opacity=".13" />
        <circle cx={currentX} cy={currentY} r="6" fill="currentColor" stroke="#fff" strokeWidth="2.5" />
      </svg>
      {hover !== null && <span className="a-chart-label" style={{ left: Math.min(width - 62, Math.max(62, currentX)), top: currentY > 48 ? currentY - 44 : currentY + 15 }}>
        {shortDate(current.record.at)} · {displayFact(current.fact)}
      </span>}
    </div>
    <div className="a-chart-foot">
      <span>{points.length} 天有测量{points.some(p => p.sameDay > 1) && ' · 同日取末条'}</span>
      <span>最低 <b>{format(Math.min(...points.map(p => p.value)), metric)}</b></span>
      <span>最高 <b>{format(Math.max(...points.map(p => p.value)), metric)}</b></span>
    </div>
  </>;
}

export function Trend({ records, inspect, add }: { records: EvidenceRecord[]; inspect: (c: Citation) => void; add: () => void }) {
  const [selection, setSelection] = useState<Metric>();
  const [range, setRange] = useState(14);
  const data = useMemo(() => ({ temperature_c: readings(records, 'temperature_c'), pulse_bpm: readings(records, 'pulse_bpm') }), [records]);
  const metric = selection ?? (data.temperature_c.length || !data.pulse_bpm.length ? 'temperature_c' : 'pulse_bpm');
  const points = period(data[metric], range);
  return <section className="a-card a-chart" aria-label="测量趋势" data-metric={metric}>
    <div className="a-between">
      <div className="a-switch">
        {metrics.map(({ key, label, icon: Icon }) => <button key={key} aria-pressed={key === metric} onClick={() => setSelection(key)}>
          <Icon size={17} />{label}
        </button>)}
      </div>
      <label className="a-period" title="以最后一次测量为截止日">
        <select value={range} onChange={e => setRange(Number(e.target.value))} aria-label="趋势时间范围">
          <option value={7}>7 天</option><option value={14}>14 天</option><option value={30}>30 天</option><option value={0}>全部</option>
        </select>
        <ChevronDown size={14} />
      </label>
    </div>
    {points.length ? <Series key={`${metric}-${range}`} points={points} metric={metric} inspect={inspect} />
      : <div className="a-empty"><HeartPulse /><h3>还没有{metrics.find(m => m.key === metric)?.label}记录</h3>
        <p>添加一条测量，查看随时间变化的数值。</p><button className="a-btn" onClick={add}>记录测量</button></div>}
  </section>;
}
