'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { format, parseISO } from 'date-fns';
import { id as localeID } from 'date-fns/locale';
import TopViralDashboard from '@/components/TopViralDashboard';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler);

export default function DashboardTotalPage() {
  const [interval, setIntervalVal] = useState<'daily'|'weekly'|'monthly'>('weekly');
  const [metric, setMetric] = useState<'views'|'likes'|'comments'>('views');
  // Default start: 90 days ago
  const [start, setStart] = useState<string>(() => {
    const d = new Date(); d.setUTCDate(d.getUTCDate() - 90);
    return d.toISOString().slice(0,10);
  });
  const [end, setEnd] = useState<string>(()=> new Date().toISOString().slice(0,10));
  const [platformFilter, setPlatformFilter] = useState<'all'|'tiktok'|'instagram'|'youtube'>('all');
  const [showPosts, setShowPosts] = useState<boolean>(false);
  const [postsShowTotal, setPostsShowTotal] = useState<boolean>(true);
  const [postsShowTikTok, setPostsShowTikTok] = useState<boolean>(true);
  const [postsShowInstagram, setPostsShowInstagram] = useState<boolean>(true);
  const [postsShowYouTube, setPostsShowYouTube] = useState<boolean>(true);
  const [hiddenLegends, setHiddenLegends] = useState<Set<string>>(new Set());
  const [postsData, setPostsData] = useState<any[]>([]);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const [activeCampaignName, setActiveCampaignName] = useState<string | null>(null);

  const palette = ['#3b82f6','#ef4444','#22c55e','#eab308','#8b5cf6','#06b6d4','#f97316','#f43f5e','#10b981'];

  const load = async () => {
    setLoading(true);
    try {
      // Use daily interval when date range is <= 60 days, otherwise weekly
      const daysDiff = Math.ceil((new Date(end+'T00:00:00Z').getTime() - new Date(start+'T00:00:00Z').getTime()) / (1000*60*60*24));
      const effectiveInterval = daysDiff <= 60 ? 'daily' : 'weekly';
      const url = new URL('/api/dashboard/series', window.location.origin);
      url.searchParams.set('start', start);
      url.searchParams.set('end', end);
      url.searchParams.set('interval', effectiveInterval);
      const res = await fetch(url.toString(), { cache: 'no-store' });
      const json = await res.json();

      // Ensure platform arrays exist
      try {
        if (Array.isArray(json?.groups)) {
          const isAllZero = (arr: any[]) => arr.every((s: any) => !Number(s.views) && !Number(s.likes) && !Number(s.comments));
          const needTT = !Array.isArray(json?.total_tiktok) || json.total_tiktok.length === 0;
          const needIG = !Array.isArray(json?.total_instagram) || json.total_instagram.length === 0;
          const needYT = !Array.isArray(json?.total_youtube) || json.total_youtube.length === 0 || isAllZero(json.total_youtube);
          if (needTT || needIG || needYT) {
            const sumByDate = (arrs: any[][], pick: (s:any)=>{views:number;likes:number;comments:number;shares?:number;saves?:number}) => {
              const map = new Map<string, any>();
              for (const g of arrs) {
                for (const s of g||[]) {
                  const k = String(s.date);
                  const v = pick(s);
                  const cur = map.get(k) || { date: k, views:0, likes:0, comments:0, shares:0, saves:0 };
                  cur.views += Number(v.views)||0; cur.likes += Number(v.likes)||0; cur.comments += Number(v.comments)||0;
                  if (typeof v.shares === 'number') cur.shares += Number(v.shares)||0;
                  if (typeof v.saves === 'number') cur.saves += Number(v.saves)||0;
                  map.set(k, cur);
                }
              }
              return Array.from(map.values()).sort((a,b)=> a.date.localeCompare(b.date));
            };
            if (needTT) {
              const ttArrays = json.groups.map((g:any)=> g.series_tiktok || []);
              json.total_tiktok = sumByDate(ttArrays, (s:any)=>({views:s.views||0, likes:s.likes||0, comments:s.comments||0, shares:s.shares||0, saves:s.saves||0}));
            }
            if (needIG) {
              const igArrays = json.groups.map((g:any)=> g.series_instagram || []);
              json.total_instagram = sumByDate(igArrays, (s:any)=>({views:s.views||0, likes:s.likes||0, comments:s.comments||0}));
            }
            if (needYT) {
              const ytArrays = json.groups.map((g:any)=> g.series_youtube || []);
              json.total_youtube = sumByDate(ytArrays, (s:any)=>({views:s.views||0, likes:s.likes||0, comments:s.comments||0}));
              // Also add YouTube into the total series so the "Total" line includes YT
              if (Array.isArray(json.total) && json.total_youtube.length) {
                const ytMap = new Map<string, any>();
                for (const s of json.total_youtube) ytMap.set(String(s.date), s);
                for (const t of json.total) {
                  const yt = ytMap.get(String(t.date));
                  if (yt) {
                    t.views = (Number(t.views)||0) + (Number(yt.views)||0);
                    t.likes = (Number(t.likes)||0) + (Number(yt.likes)||0);
                    t.comments = (Number(t.comments)||0) + (Number(yt.comments)||0);
                  }
                }
              }
            }
          }
        }
      } catch {}

      setData(json);
      // Update interval state to match what was actually used by the API
      if (json?.interval) setIntervalVal(json.interval);
    } catch {}
    setLoading(false);
  };

  useEffect(()=>{ load(); }, [start, end, activeCampaignId]);

  // Fetch posts data from the videos API for the Posts toggle
  useEffect(() => {
    const loadPostsData = async () => {
      try {
        const campRes = await fetch('/api/campaigns', { cache: 'no-store' });
        const campaigns = await campRes.json();
        if (!Array.isArray(campaigns) || !campaigns.length) { setPostsData([]); return; }
        const results = await Promise.all(campaigns.map(async (c: any) => {
          try {
            const url = new URL(`/api/campaigns/${c.id}/videos`, window.location.origin);
            url.searchParams.set('start', start);
            url.searchParams.set('end', end);
            url.searchParams.set('summary', '1');
            const res = await fetch(url.toString(), { cache: 'no-store' });
            const json = await res.json();
            return res.ok ? json : null;
          } catch { return null; }
        }));
        const totalMap = new Map<string, any>();
        const ttMap = new Map<string, any>();
        const igMap = new Map<string, any>();
        const ytMap = new Map<string, any>();
        const mergeMap = (target: Map<string, any>, arr: any[]) => {
          for (const s of arr || []) {
            const k = String(s.date);
            const cur = target.get(k) || { views: 0, likes: 0, comments: 0, posts: 0 };
            cur.views += Number(s.views || 0);
            cur.likes += Number(s.likes || 0);
            cur.comments += Number(s.comments || 0);
            cur.posts += Number(s.posts || 0);
            target.set(k, cur);
          }
        };
        for (const r of results) {
          if (!r) continue;
          mergeMap(totalMap, r.series_total || []);
          mergeMap(ttMap, r.series_tiktok || []);
          mergeMap(igMap, r.series_instagram || []);
          mergeMap(ytMap, r.series_youtube || []);
        }
        const toArr = (m: Map<string, any>) =>
          Array.from(m.entries()).map(([date, v]) => ({ date, ...v })).sort((a, b) => a.date.localeCompare(b.date));
        const postsFromVideos = toArr(totalMap).map((d: any) => ({
          date: d.date,
          posts: d.posts || 0,
          posts_tiktok: (ttMap.get(d.date)?.posts || 0),
          posts_instagram: (igMap.get(d.date)?.posts || 0),
          posts_youtube: (ytMap.get(d.date)?.posts || 0),
        }));
        setPostsData(postsFromVideos);
      } catch { setPostsData([]); }
    };
    loadPostsData();
  }, [start, end]);

  useEffect(()=>{
    // Fetch active campaign ID
    const fetchCampaign = async () => {
      try {
        const res = await fetch('/api/leaderboard', { cache: 'no-store' });
        const json = await res.json();
        if (res.ok && json?.campaignId) {
          setActiveCampaignId(json.campaignId);
          if (json?.campaignName) setActiveCampaignName(String(json.campaignName));
        }
      } catch {}
    };
    fetchCampaign();

    // reuse /api/last-updated
    const fetchLU = async () => {
      try { const r = await fetch('/api/last-updated',{cache:'no-store'}); const j=await r.json(); if (r.ok && j?.last_updated) setLastUpdated(String(j.last_updated)); } catch {}
    };
    fetchLU();
    const t = setInterval(fetchLU, 2*60*60*1000);
    return ()=> clearInterval(t);
  }, []);

  const lastUpdatedHuman = useMemo(()=>{
    if (!lastUpdated) return null; const dt=new Date(lastUpdated); const diffMin=Math.round((Date.now()-dt.getTime())/60000); if (diffMin<60) return `${diffMin} menit lalu`; const h=Math.round(diffMin/60); if (h<24) return `${h} jam lalu`; const d=Math.round(h/24); return `${d} hari lalu`;
  }, [lastUpdated]);

  const chartData = useMemo(()=>{
    if (!data) return null;

    const src = {
      total: data?.total || [],
      total_tiktok: data?.total_tiktok || [],
      total_instagram: data?.total_instagram || [],
      total_youtube: data?.total_youtube || [],
      groups: data?.groups || [],
    };

    // Build labels based on interval
    let labels: string[];
    if (interval === 'weekly') {
      labels = (src.total || []).map((s:any)=>{
        const start = parseISO(s.date);
        const end = new Date(start.getTime()); end.setUTCDate(end.getUTCDate()+6);
        const ds = start.getUTCDate();
        const de = end.getUTCDate();
        const tail = format(end,'MMM yyyy', { locale: localeID });
        return `${ds}-${de} ${tail}`;
      });
    } else if (interval === 'monthly') {
      labels = (src.total || []).map((s:any)=> format(parseISO(s.date),'MMM yyyy', {locale: localeID}));
    } else {
      labels = (src.total || []).map((s:any)=> format(parseISO(s.date),'d MMM', {locale: localeID}));
    }
    const datasets:any[] = [];

    // Total first (filtered by platform)
    let totalSeries = src.total || [];
    if (platformFilter === 'tiktok' && Array.isArray(src.total_tiktok) && src.total_tiktok.length) {
      totalSeries = src.total_tiktok;
    } else if (platformFilter === 'instagram' && Array.isArray(src.total_instagram) && src.total_instagram.length) {
      totalSeries = src.total_instagram;
    } else if (platformFilter === 'youtube' && Array.isArray(src.total_youtube) && src.total_youtube.length) {
      totalSeries = src.total_youtube;
    }

    const totalVals = totalSeries.map((s:any)=> metric==='likes'? s.likes : metric==='comments'? s.comments : s.views);
    datasets.push({
      label: platformFilter === 'all' ? 'Total' : platformFilter === 'tiktok' ? 'TikTok' : platformFilter === 'instagram' ? 'Instagram' : 'YouTube',
      data: totalVals,
      borderColor: palette[0],
      backgroundColor: palette[0]+'33',
      fill: true,
      tension: 0.35,
      yAxisID: 'y'
    });

    // Platform breakdown if available (only when 'all' selected)
    const alignToTotal = (series: any[]) => {
      const map: Record<string, any> = {};
      for (const s of series) map[String(s.date)] = s;
      return totalSeries.map((t: any) => {
        const it = map[String(t.date)];
        return it ? (metric==='likes'? it.likes : metric==='comments'? it.comments : it.views) : 0;
      });
    };
    if (platformFilter === 'all') {
      if (Array.isArray(src.total_tiktok) && src.total_tiktok.length) {
        datasets.push({ label:'TikTok', data: alignToTotal(src.total_tiktok), borderColor: '#38bdf8', backgroundColor: 'rgba(56,189,248,0.15)', fill: false, tension: 0.35, yAxisID: 'y' });
      }
      if (Array.isArray(src.total_instagram) && src.total_instagram.length) {
        datasets.push({ label:'Instagram', data: alignToTotal(src.total_instagram), borderColor: '#f43f5e', backgroundColor: 'rgba(244,63,94,0.15)', fill: false, tension: 0.35, yAxisID: 'y' });
      }
      if (Array.isArray(src.total_youtube) && src.total_youtube.length) {
        datasets.push({ label:'YouTube', data: alignToTotal(src.total_youtube), borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.15)', fill: false, tension: 0.35, yAxisID: 'y' });
      }
    }

    // Per group lines (filter by platform)
    for (let i=0;i<(src.groups||[]).length;i++){
      const g = src.groups[i];
      let seriesToUse = g.series || [];

      if (platformFilter === 'tiktok' && g.series_tiktok) {
        seriesToUse = g.series_tiktok;
      } else if (platformFilter === 'instagram' && g.series_instagram) {
        seriesToUse = g.series_instagram;
      } else if (platformFilter === 'youtube' && g.series_youtube) {
        seriesToUse = g.series_youtube;
      }

      const map:Record<string,any> = {};
      seriesToUse.forEach((s:any)=>{ map[String(s.date)] = s; });
      const vals = (totalSeries).map((t:any)=>{
        const it = map[String(t.date)] || { views:0, likes:0, comments:0 };
        return metric==='likes'? it.likes : metric==='comments'? it.comments : it.views;
      });
      const color = palette[(i+1)%palette.length];
      datasets.push({ label: g.name, data: vals, borderColor: color, backgroundColor: color+'33', fill: false, tension:0.35, yAxisID: 'y' });
    }

    // Build _periods for Posts chart alignment
    const _periods = (src.total || []).map((s:any) => {
      const d = String(s.date);
      if (interval === 'weekly') {
        const sd = new Date(d + 'T00:00:00Z');
        const ed = new Date(sd.getTime()); ed.setUTCDate(ed.getUTCDate() + 6);
        return { start: d, end: ed.toISOString().slice(0,10) };
      } else if (interval === 'monthly') {
        const sd = new Date(d + 'T00:00:00Z');
        const ed = new Date(sd.getTime()); ed.setUTCMonth(ed.getUTCMonth() + 1); ed.setUTCDate(ed.getUTCDate() - 1);
        return { start: d, end: ed.toISOString().slice(0,10) };
      }
      return { start: d, end: d };
    });
    return { labels, datasets, _periods };
  }, [data, metric, interval, start, end, platformFilter]);

  // Posts chart data - derived from videos API (same source of truth as detail video page)
  const postsChartData = useMemo(() => {
    if (!postsData || postsData.length === 0 || !chartData) return null;

    const buildMap = (key: string) => {
      const m = new Map<string, number>();
      postsData.forEach((p: any) => m.set(String(p.date), Number(p[key] || 0)));
      return m;
    };
    const totalMap = buildMap('posts');
    const tiktokMap = buildMap('posts_tiktok');
    const instagramMap = buildMap('posts_instagram');
    const youtubeMap = buildMap('posts_youtube');

    const labels = chartData.labels as string[];
    const periods = (chartData as any)._periods as Array<{ start: string; end: string }> | null;

    const aggregate = (postsMap: Map<string, number>) => {
      if (!periods || periods.length === 0) {
        return Array.from({ length: labels.length }, (_, i) => {
          const entries = Array.from(postsMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
          return entries[i] ? entries[i][1] : 0;
        });
      }
      return periods.map((p) => {
        let sum = 0;
        for (const [ds, count] of postsMap.entries()) {
          if (ds >= p.start && ds <= p.end) sum += count;
        }
        return sum;
      });
    };

    const datasets: any[] = [];
    if (postsShowTotal) {
      datasets.push({ label: 'Total Posts', data: aggregate(totalMap), borderColor: '#a855f7', backgroundColor: 'rgba(168,85,247,0.15)', fill: true, tension: 0.35 });
    }
    if (postsShowTikTok) {
      datasets.push({ label: 'TikTok', data: aggregate(tiktokMap), borderColor: '#38bdf8', backgroundColor: 'rgba(56,189,248,0.10)', fill: false, tension: 0.35 });
    }
    if (postsShowInstagram) {
      datasets.push({ label: 'Instagram', data: aggregate(instagramMap), borderColor: '#f43f5e', backgroundColor: 'rgba(244,63,94,0.10)', fill: false, tension: 0.35 });
    }
    if (postsShowYouTube) {
      datasets.push({ label: 'YouTube', data: aggregate(youtubeMap), borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,0.10)', fill: false, tension: 0.35 });
    }

    if (datasets.length === 0) return null;

    return { labels, datasets };
  }, [postsData, chartData, postsShowTotal, postsShowTikTok, postsShowInstagram, postsShowYouTube]);

  // Crosshair + floating label
  const chartRef = useRef<any>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  // Re-apply hidden state to chart after React re-renders (Chart.js resets meta.hidden)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || hiddenLegends.size === 0) return;
    let changed = false;
    chart.data.datasets.forEach((_ds: any, i: number) => {
      const meta = chart.getDatasetMeta(i);
      const label = chart.data.datasets[i].label || '';
      const shouldHide = hiddenLegends.has(label);
      if (shouldHide && !meta.hidden) { meta.hidden = true; changed = true; }
      if (!shouldHide && meta.hidden) { meta.hidden = null; changed = true; }
    });
    if (changed) chart.update('none');
  }, [hiddenLegends, chartData]);

  // Grand totals from the series data
  const grandTotals = useMemo(() => {
    if (!data) return { views: 0, likes: 0, comments: 0 };
    const sumArr = (arr:any[] = []) => arr.reduce((a:any,s:any)=>({
      views: (a.views||0) + Number(s.views||0),
      likes: (a.likes||0) + Number(s.likes||0),
      comments: (a.comments||0) + Number(s.comments||0)
    }), { views:0, likes:0, comments:0 });

    if (platformFilter === 'tiktok' && Array.isArray(data.total_tiktok)) {
      return sumArr(data.total_tiktok);
    } else if (platformFilter === 'instagram' && Array.isArray(data.total_instagram)) {
      return sumArr(data.total_instagram);
    } else if (platformFilter === 'youtube' && Array.isArray(data.total_youtube)) {
      return sumArr(data.total_youtube);
    } else {
      return sumArr(data.total || []);
    }
  }, [data, platformFilter]);

  const crosshairPlugin = useMemo(()=>({
    id: 'crosshairPlugin',
    afterDraw(chart:any){
      const { ctx, chartArea } = chart; if (!chartArea) return; const { top,bottom,left,right }=chartArea;
      const active = chart.tooltip && chart.tooltip.getActiveElements ? chart.tooltip.getActiveElements() : [];
      let idx: number | null = null; let x: number | null = null;
      if (active && active.length>0){ idx=active[0].index; x=active[0].element.x; } else {
        const labels = chart.data?.labels||[]; if (!labels.length) return; idx=labels.length-1; const meta=chart.getDatasetMeta(0); const el=meta?.data?.[idx]; x=el?.x??null; }
      if (idx==null || x==null) return;
      ctx.save(); ctx.strokeStyle='rgba(255,255,255,0.25)'; ctx.setLineDash([4,4]); ctx.beginPath(); ctx.moveTo(x,top); ctx.lineTo(x,bottom); ctx.stroke(); ctx.restore();
      try{
        const label = String(chart.data.labels[idx]);
        const totalDs = chart.data.datasets?.[0];
        const v = Array.isArray(totalDs?.data)? Number(totalDs.data[idx]||0):0;
        const numTxt = new Intl.NumberFormat('id-ID').format(Math.round(v));
        const dateTxt = label;

        ctx.save();
        ctx.font='bold 13px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial';
        const padX=10, padY=8;
        const numW = ctx.measureText(numTxt).width;
        ctx.font='11px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial';
        const dateW = ctx.measureText(dateTxt).width;
        const boxW = Math.max(numW, dateW) + padX*2;
        const boxH = 38;
        const bx = left + 10;
        const by = top + 10;
        const r=6;

        ctx.fillStyle='rgba(0,0,0,0.75)';
        ctx.beginPath();
        ctx.moveTo(bx+r,by); ctx.lineTo(bx+boxW-r,by); ctx.quadraticCurveTo(bx+boxW,by,bx+boxW,by+r);
        ctx.lineTo(bx+boxW,by+boxH-r); ctx.quadraticCurveTo(bx+boxW,by+boxH,bx+boxW-r,by+boxH);
        ctx.lineTo(bx+r,by+boxH); ctx.quadraticCurveTo(bx,by+boxH,bx,by+boxH-r);
        ctx.lineTo(bx,by+r); ctx.quadraticCurveTo(bx,by,bx+r,by);
        ctx.closePath(); ctx.fill();

        ctx.font='bold 13px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial';
        ctx.fillStyle='#fff';
        ctx.fillText(numTxt, bx+padX, by+18);

        ctx.font='11px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial';
        ctx.fillStyle='rgba(255,255,255,0.6)';
        ctx.fillText(dateTxt, bx+padX, by+32);

        ctx.restore();
      } catch {}
    }
  }), []);

  return (
    <div className="min-h-screen p-4 md:p-8">
      {/* Header with totals */}
      <div className="glass rounded-2xl p-3 sm:p-4 border border-white/10 mb-4">
        <div className="flex flex-wrap gap-x-3 sm:gap-x-4 gap-y-1 text-xs sm:text-sm text-white/70">
          {data && (
            <>
              <span>Views: <strong className="text-white">{Number(grandTotals.views).toLocaleString('id-ID')}</strong></span>
              <span>Likes: <strong className="text-white">{Number(grandTotals.likes).toLocaleString('id-ID')}</strong></span>
              <span>Comments: <strong className="text-white">{Number(grandTotals.comments).toLocaleString('id-ID')}</strong></span>
              {lastUpdatedHuman && (
                <span className="sm:ml-auto text-white/60 w-full sm:w-auto mt-1 sm:mt-0">Terakhir diperbarui: <strong className="text-white/80">{lastUpdatedHuman}</strong></span>
              )}
            </>
          )}
        </div>
        <div className="mt-3">
          <div className="flex items-center gap-1.5 sm:gap-2 w-full">
            <input type="date" value={start} onChange={(e)=>setStart(e.target.value)} className="px-2 sm:px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 text-white/80 text-xs sm:text-sm flex-1 sm:flex-none min-w-0"/>
            <span className="text-white/50 text-xs">s/d</span>
            <input type="date" value={end} onChange={(e)=>setEnd(e.target.value)} className="px-2 sm:px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 text-white/80 text-xs sm:text-sm flex-1 sm:flex-none min-w-0"/>
          </div>
        </div>
      </div>

      {/* Controls: Posts on left, Metric on right */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-1 rounded bg-white/20 text-white">Post Date</span>
          <button
            className={`px-2 py-1 rounded flex items-center gap-1 ${showPosts?'bg-white/20 text-white':'text-white/70 hover:text-white hover:bg-white/10'}`}
            onClick={()=>setShowPosts(!showPosts)}
          >
            <span className="text-[#a855f7]">●</span> Posts
          </button>
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          <span className="text-white/60 hidden sm:inline">Metric:</span>
          <button className={`px-2 py-1 rounded ${metric==='views'?'bg-white/20 text-white':'text-white/70 hover:text-white hover:bg-white/10'}`} onClick={()=>setMetric('views')}>Views</button>
          <button className={`px-2 py-1 rounded ${metric==='likes'?'bg-white/20 text-white':'text-white/70 hover:text-white hover:bg-white/10'}`} onClick={()=>setMetric('likes')}>Likes</button>
          <button className={`px-2 py-1 rounded ${metric==='comments'?'bg-white/20 text-white':'text-white/70 hover:text-white hover:bg-white/10'}`} onClick={()=>setMetric('comments')}>Comments</button>
        </div>
      </div>

      <div className="glass rounded-2xl p-4 md:p-6 border border-white/10 overflow-x-auto">
        {loading && <p className="text-white/60">Memuat...</p>}
        {/* Main chart (Views/Likes/Comments) - hidden when Posts enabled */}
        {!loading && !showPosts && chartData && (
          <Line ref={chartRef} data={chartData} plugins={[crosshairPlugin]} options={{
            responsive:true,
            interaction:{ mode:'index', intersect:false },
            plugins:{
              legend:{
                labels:{ color:'rgba(255,255,255,0.8)'},
                onClick: (_e: any, legendItem: any, legend: any) => {
                  const index = legendItem.datasetIndex;
                  const ci = legend.chart;
                  const meta = ci.getDatasetMeta(index);
                  meta.hidden = meta.hidden === null ? !ci.data.datasets[index].hidden : null;
                  ci.update();
                  const label = legendItem.text;
                  if (label && label !== 'Total') {
                    setHiddenLegends(prev => {
                      const next = new Set(prev);
                      if (next.has(label)) next.delete(label); else next.add(label);
                      return next;
                    });
                  }
                }
              },
              tooltip: {
                filter: function(tooltipItem: any) {
                  const label = tooltipItem.dataset.label || '';
                  const value = tooltipItem.parsed.y;
                  if (label.startsWith('Group') && value === 0) return false;
                  return true;
                }
              }
            },
            scales:{
              x:{
                ticks:{ color:'rgba(255,255,255,0.6)', autoSkip: false, maxRotation: 90, minRotation: 45, font: { size: 9 } },
                grid:{ color:'rgba(255,255,255,0.06)'}
              },
              y:{
                type: 'linear', display: true, position: 'left',
                ticks:{ color:'rgba(255,255,255,0.6)'},
                grid:{ color:'rgba(255,255,255,0.06)'}
              }
            },
            onHover: (_e:any, el:any[])=> setActiveIndex(el && el.length>0 ? (el[0].index ?? null) : null)
          }} onMouseLeave={()=> setActiveIndex(null)} />
        )}
        {/* Posts chart - shown only when Posts enabled */}
        {!loading && showPosts && postsChartData && (
          <Line data={postsChartData} options={{
            responsive:true,
            interaction:{ mode:'index', intersect:false },
            plugins:{
              legend:{ labels:{ color:'rgba(255,255,255,0.8)'} }
            },
            scales:{
              x:{
                ticks:{ color:'rgba(255,255,255,0.6)', autoSkip: true, maxRotation: 90, minRotation: 45, font: { size: 9 } },
                grid:{ color:'rgba(255,255,255,0.06)'}
              },
              y:{
                type: 'linear', display: true, position: 'left',
                ticks:{ color:'#a855f7' },
                grid:{ color:'rgba(255,255,255,0.06)'},
                beginAtZero: true
              }
            }
          }} />
        )}
        {!loading && showPosts && !postsChartData && (
          <p className="text-white/40 text-sm text-center py-8">Tidak ada data posts</p>
        )}
      </div>

      {/* Top 15 Video FYP Section (aggregate across all groups when campaignId undefined) */}
      <div className="mt-8">
        <TopViralDashboard
          days={30}
          limit={15}
        />
      </div>
    </div>
  );
}
