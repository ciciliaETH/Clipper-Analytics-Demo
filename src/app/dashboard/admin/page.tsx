'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { User } from '@/types';
import { FaEdit, FaTrash, FaPlus, FaTimes } from 'react-icons/fa';
import { FiUpload, FiUser } from 'react-icons/fi';
import { Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  Legend,
} from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

export default function AdminPage() {
  const supabase = createClient();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Prizes state (active campaign)
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const [firstPrize, setFirstPrize] = useState<number | typeof NaN>(0);
  const [secondPrize, setSecondPrize] = useState<number | typeof NaN>(0);
  const [thirdPrize, setThirdPrize] = useState<number | typeof NaN>(0);
  const [savingPrizes, setSavingPrizes] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [currentUser, setCurrentUser] = useState<Partial<User> & { email?: string } | null>(null);
  const [password, setPassword] = useState('');
  const [showPasswordField, setShowPasswordField] = useState(false);
  // Tag inputs for TikTok & Instagram
  const [tikTags, setTikTags] = useState<string[]>([]);
  const [igTags, setIgTags] = useState<string[]>([]);
  const [ytTags, setYtTags] = useState<string[]>([]);
  const [tikInput, setTikInput] = useState('');
  const [igInput, setIgInput] = useState('');
  const [ytInput, setYtInput] = useState('');
  const [searchName, setSearchName] = useState('');
  // Profile picture modal
  const [showPictureModal, setShowPictureModal] = useState(false);
  const [selectedPictureUrl, setSelectedPictureUrl] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Deliverables state (inline mini bar + popup detail)
  const [delMap, setDelMap] = useState<Map<string, { tiktok: number; instagram: number; youtube: number }>>(new Map());
  const [delStart, setDelStart] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 7);
    return d.toISOString().slice(0, 10);
  });
  const [delEnd, setDelEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [delLoading, setDelLoading] = useState(false);
  const [delUser, setDelUser] = useState<User | null>(null);

  const loadDeliverables = useCallback(async () => {
    setDelLoading(true);
    try {
      const res = await fetch(`/api/admin/deliverables?start=${delStart}&end=${delEnd}`);
      if (res.ok) {
        const j = await res.json();
        const m = new Map<string, { tiktok: number; instagram: number; youtube: number }>();
        for (const d of j.data || []) m.set(d.name, { tiktok: d.tiktok, instagram: d.instagram, youtube: d.youtube });
        setDelMap(m);
      }
    } catch (e) {
      console.error('Failed to load deliverables', e);
    } finally {
      setDelLoading(false);
    }
  }, [delStart, delEnd]);

  useEffect(() => { loadDeliverables(); }, [loadDeliverables]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/get-users');
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Gagal memuat data Karyawan.');
      }
      const data = await response.json();
      setUsers(data);
    } catch (err: any) {
      setError(err.message);
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  // ESC key to close any open modal/card
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (delUser) setDelUser(null);
        else if (showPictureModal) setShowPictureModal(false);
        else if (showModal) { setShowModal(false); setError(null); }
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [delUser, showPictureModal, showModal]);

  useEffect(() => {
    // load active campaign and prizes
    (async () => {
      try {
        const res = await fetch('/api/leaderboard');
        const j = await res.json();
        if (res.ok && j?.campaignId) {
          setActiveCampaignId(j.campaignId);
          if (j?.prizes) {
            setFirstPrize(Number(j.prizes.first_prize) || 0);
            setSecondPrize(Number(j.prizes.second_prize) || 0);
            setThirdPrize(Number(j.prizes.third_prize) || 0);
          } else {
            const rp = await fetch(`/api/campaigns/${j.campaignId}/prizes`);
            const pj = await rp.json();
            if (rp.ok) {
              setFirstPrize(Number(pj.first_prize) || 0);
              setSecondPrize(Number(pj.second_prize) || 0);
              setThirdPrize(Number(pj.third_prize) || 0);
            }
          }
        }
      } catch {}
    })();
  }, []);

  const savePrizes = async () => {
    if (!activeCampaignId) return;
    setSavingPrizes(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${activeCampaignId}/prizes`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ first_prize: isNaN(firstPrize) ? 0 : firstPrize, second_prize: isNaN(secondPrize) ? 0 : secondPrize, third_prize: isNaN(thirdPrize) ? 0 : thirdPrize })
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'Gagal menyimpan hadiah');
    } catch (e: any) {
      setError(e?.message || 'Gagal menyimpan hadiah');
    } finally {
      setSavingPrizes(false);
    }
  };

  // Campaign Participants list
  const [cpList, setCpList] = useState<{ platform: string; username: string; created_at: string }[]>([]);
  const [cpCampaignId, setCpCampaignId] = useState<string | null>(null);
  const [cpCampaignName, setCpCampaignName] = useState<string>('');
  const [cpLoading, setCpLoading] = useState(false);
  const [cpFilter, setCpFilter] = useState<'all' | 'tiktok' | 'instagram' | 'youtube'>('all');
  const [cpSearch, setCpSearch] = useState('');

  const loadCampaignParticipants = useCallback(async () => {
    setCpLoading(true);
    try {
      const res = await fetch('/api/admin/campaign-participants');
      const j = await res.json();
      if (res.ok) {
        setCpList(j.participants || []);
        setCpCampaignId(j.campaignId || null);
        setCpCampaignName(j.campaignName || '');
      }
    } catch (e) {
      console.error('Failed to load campaign participants', e);
    } finally {
      setCpLoading(false);
    }
  }, []);

  useEffect(() => { loadCampaignParticipants(); }, [loadCampaignParticipants]);

  const removeCampaignParticipant = async (platform: string, username: string) => {
    if (!cpCampaignId) return;
    if (!confirm(`Hapus ${username} (${platform}) dari campaign?`)) return;
    try {
      const res = await fetch('/api/admin/campaign-participants', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, username, campaignId: cpCampaignId }),
      });
      if (res.ok) {
        setCpList(prev => prev.filter(p => !(p.platform === platform && p.username === username)));
      }
    } catch (e) {
      console.error('Failed to remove participant', e);
    }
  };

  // Quick Add Username (tanpa buat akun)
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickPlatform, setQuickPlatform] = useState<'tiktok'|'instagram'|'youtube'>('tiktok');
  const [quickUsername, setQuickUsername] = useState('');
  const [quickGroupId, setQuickGroupId] = useState<string>('');
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickResults, setQuickResults] = useState<string[]>([]);
  const [groupsList, setGroupsList] = useState<{ id: string; name: string }[]>([]);

  // Load groups for Quick Add dropdown
  useEffect(() => {
    (async () => {
      try {
        const s = createClient();
        const { data } = await s.from('groups').select('id, name').order('name');
        setGroupsList(data || []);
      } catch {}
    })();
  }, []);

  const handleQuickAdd = async () => {
    if (!quickUsername.trim()) return;
    setQuickLoading(true);
    setQuickResults([]);
    try {
      const res = await fetch('/api/admin/quick-add-username', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: quickPlatform,
          username: quickUsername.trim(),
          groupId: quickGroupId || undefined,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'Gagal menambahkan');
      setQuickResults(j.results || ['Berhasil ditambahkan!']);
      setQuickUsername('');
      loadCampaignParticipants();
    } catch (e: any) {
      setQuickResults([`Error: ${e.message}`]);
    } finally {
      setQuickLoading(false);
    }
  };

  const openModalForCreate = () => {
    setIsEditing(false);
    setCurrentUser({ role: 'karyawan' });
    setPassword('');
    setShowPasswordField(true); // create needs password
    setTikTags([]); setIgTags([]); setYtTags([]); setTikInput(''); setIgInput(''); setYtInput('');
    setShowModal(true);
  };

  const openModalForEdit = (user: User) => {
    setIsEditing(true);
    setCurrentUser(user);
    setPassword('');
    setShowPasswordField(false); // hidden by default on edit
    // Pre-fill multi usernames (primary + extras) into tags
    const extras: string[] = (user as any).extra_tiktok_usernames || [];
    const prim = user.tiktok_username ? [String(user.tiktok_username)] : [];
    const all = [...prim, ...extras].map((u:string)=> String(u).replace(/^@/, '').toLowerCase()).filter(Boolean);
    setTikTags(Array.from(new Set(all)));
    const igExtras: string[] = (user as any).extra_instagram_usernames || [];
    const igPrim = (user as any).instagram_username ? [String((user as any).instagram_username)] : [];
    const allIG = [...igPrim, ...igExtras].map((u:string)=> String(u).replace(/^@/, '').toLowerCase()).filter(Boolean);
    setIgTags(Array.from(new Set(allIG)));
    
    // YouTube
    const ytExtrasIds: string[] = (user as any).extra_youtube_channel_ids || [];
    const ytPrimId = (user as any).youtube_channel_id ? [String((user as any).youtube_channel_id)] : [];
    const ytExtrasNames: string[] = (user as any).extra_youtube_usernames || [];
    // Merge IDs and Usernames for the input display (since user handles both in same input)
    const allYT = [...ytPrimId, ...ytExtrasIds, ...ytExtrasNames].map((u:string)=> String(u).trim().replace(/^@/, '')).filter(Boolean);
    setYtTags(Array.from(new Set(allYT)));
    
    setTikInput(''); setIgInput(''); setYtInput('');
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setCurrentUser(null);
    setError(null);
  };

  const handleAdminAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentUser?.id) return;
    // validations
    if (file.size > 5 * 1024 * 1024) { alert('Ukuran file maksimal 5MB'); return; }
    const allowed = ['image/jpeg','image/jpg','image/png','image/gif','image/webp'];
    if (!allowed.includes(file.type)) { alert('Format file harus JPEG/PNG/GIF/WebP'); return; }
    setUploadingAvatar(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const res = await fetch(`/api/admin/users/${encodeURIComponent(currentUser.id)}/upload-profile-picture`, { method: 'POST', body: fd });
      const j = await res.json().catch(()=>({}));
      if (!res.ok) throw new Error(j?.error || 'Gagal upload');
      // Update UI
      setCurrentUser(prev => prev ? { ...prev, profile_picture_url: j.url } as any : prev);
      await loadUsers();
    } catch (e:any) {
      alert(String(e?.message||e));
    } finally { setUploadingAvatar(false); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;

    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/manage-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          isEditing,
          userData: {
            ...currentUser,
            tiktok_username: tikTags[0] || '',
            tiktok_usernames: tikTags,
            instagram_username: igTags[0] || '',
            instagram_usernames: igTags,
            youtube_channel_id: ytTags[0] || '',
            youtube_channel_ids: ytTags,
          },
          password: password || null,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Terjadi kesalahan pada server.');
      }

      await loadUsers();
      closeModal();
    } catch (err: any) {
      setError(err.message);
      console.error('Error submitting form:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (userId: string) => {
    if (!window.confirm('Apakah Anda yakin ingin menghapus Karyawan ini? Tindakan ini tidak dapat dibatalkan.')) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/manage-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          isDeleting: true,
          userId,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Terjadi kesalahan pada server.');
      }
      
      await loadUsers();
    } catch (err: any) {
      setError(err.message);
      console.error('Error deleting user:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setCurrentUser(prev => prev ? { ...prev, [name]: value } : null);
  };

  // Backfill messages / details (used by group backfill)
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null);
  const [backfillDetail, setBackfillDetail] = useState<any | null>(null);

  // Backfill khusus campaign aktif + auto-refresh snapshot
  const [campaignBackfilling, setCampaignBackfilling] = useState(false);
  const runActiveCampaignBackfill = async () => {
    if (!activeCampaignId) { alert('Tidak ada campaign aktif'); return; }
    if (!confirm('Refresh semua karyawan, Proses 15 Menit')) return;
    setCampaignBackfilling(true);
    setBackfillMsg(null); setBackfillDetail(null);
    try {
      // 1) Ambil peserta TikTok
      const partsRes = await fetch(`/api/campaigns/${activeCampaignId}/participants`);
      const parts = await partsRes.json();
      if (!partsRes.ok) throw new Error(parts?.error || 'Gagal mengambil peserta');
      const usernames = (parts || []).map((p:any)=> String(p.tiktok_username||p.username||'').replace(/^@/, '').toLowerCase()).filter(Boolean);
      if (!usernames.length) throw new Error('Peserta kosong');
      // 1b) Ambil peserta Instagram (jika ada)
      let igUsernames: string[] = [];
      try {
        const igRes = await fetch(`/api/campaigns/${activeCampaignId}/participants/ig`);
        const igParts = await igRes.json();
        if (igRes.ok) igUsernames = (igParts||[]).map((r:any)=> String(r.instagram_username||'').replace(/^@/, '').toLowerCase()).filter(Boolean);
      } catch {}
      // 2) Backfill all-time (default start jauh)
      const body = { usernames, instagram_usernames: igUsernames, chunkMonthly: false } as any;
      const bfRes = await fetch('/api/backfill/run', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
      const bf = await bfRes.json().catch(()=>({}));
      if (!bfRes.ok) throw new Error(bf?.error || 'Backfill gagal');
      // 3) Refresh snapshot campaign agar UI terlihat
      const rfRes = await fetch(`/api/campaigns/${activeCampaignId}/refresh`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({}) });
      const rf = await rfRes.json().catch(()=>({}));
      if (!rfRes.ok) throw new Error(rf?.error || 'Refresh snapshot gagal');
      setBackfillMsg(`Backfill & refresh selesai. Peserta: ${usernames.length}`);
      setBackfillDetail({ backfill: bf, refresh: rf });
    } catch (e:any) {
      setBackfillMsg(e?.message || 'Backfill gagal');
    } finally {
      setCampaignBackfilling(false);
    }
  };

  // Instagram tools: Resolve IG user_ids + optional fetch
  const [resolvingIG, setResolvingIG] = useState(false);
  const [resolveMsg, setResolveMsg] = useState<string | null>(null);
  const [resolveDetail, setResolveDetail] = useState<any | null>(null);
  const [resolveLimit, setResolveLimit] = useState<number>(1000);
  const [resolveFetch, setResolveFetch] = useState<boolean>(false);
  const [resolveForce, setResolveForce] = useState<boolean>(false);
  const runResolveIG = async () => {
    if (!confirm('Jalankan resolusi Instagram user_id untuk semua username yang dikenal?')) return;
    setResolvingIG(true); setResolveMsg(null); setResolveDetail(null);
    try {
      const res = await fetch('/api/admin/ig/resolve-user-ids', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: resolveLimit, fetch: resolveFetch, force: resolveForce })
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j?.error || 'Gagal resolve user_id');
      setResolveMsg(`Resolved: ${j.resolved || 0} dari ${j.users || 0} pengguna. Fetch triggered: ${j.fetched || 0}. Failures: ${j.failures || 0}`);
      setResolveDetail(j);
    } catch (e:any) {
      setResolveMsg(e?.message || 'Gagal resolve user_id');
    } finally {
      setResolvingIG(false);
    }
  };

  // Smart batch refresh for Instagram with auto-continuation
  const [refreshingIG, setRefreshingIG] = useState(false);
  const [igProgress, setIgProgress] = useState<{current: number; total: number; success: number; failed: number} | null>(null);
  const [igResults, setIgResults] = useState<any>(null);
  const [showIgContinueDialog, setShowIgContinueDialog] = useState(false);
  const [igOffset, setIgOffset] = useState(0); // Track batch offset
  const [igBatchSession, setIgBatchSession] = useState({
    totalSuccess: 0,
    totalFailed: 0,
    processed: new Set<string>()
  });
  const [autoIGMode, setAutoIGMode] = useState(false); // AUTO-CONTINUE MODE

  const runIGBatch = async (continueSession = false, customOffset?: number) => {
    setRefreshingIG(true);
    setShowIgContinueDialog(false);
    
    if (!continueSession) {
      setIgOffset(0);
      setIgResults(null);
      setIgProgress(null);
      setIgBatchSession({ totalSuccess: 0, totalFailed: 0, processed: new Set<string>() });
    }

    try {
      // CRITICAL: Use customOffset from auto-continue to avoid React state async issue
      const currentOffset = customOffset !== undefined ? customOffset : (continueSession ? igOffset : 0);
      console.log('[Instagram Refresh] Starting refresh');
      console.log('[Instagram Refresh] Using offset:', currentOffset);
      console.log('[Instagram Refresh] Auto mode:', autoIGMode ? 'ENABLED (will process ALL batches)' : 'DISABLED (single batch)');
      
      const res = await fetch('/api/admin/ig/refresh-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          offset: currentOffset,
          // Fetch ALL usernames (with or without resolved user_id). The fetch-ig route
          // can resolve/derive user IDs and also supports username-based fallback.
          only_with_user_id: false,
          include_details: true,
          auto_continue: autoIGMode // Send flag to server (though server ignores it now)
        })
      });
      
      // Handle non-JSON responses (errors)
      const contentType = res.headers.get('content-type');
      let j: any;
      if (contentType && contentType.includes('application/json')) {
        j = await res.json();
      } else {
        const text = await res.text();
        throw new Error(`Server error (${res.status}): ${text.substring(0, 200)}`);
      }
      
      if (!res.ok) throw new Error(j?.error || 'Gagal refresh Instagram');

      // Update offset for next batch
      const nextOffset = j.next_offset || igOffset;
      if (j.next_offset) {
        setIgOffset(j.next_offset);
      }
      
      setIgResults(j);
      setIgProgress({
        current: j.total_processed || 0, 
        total: j.usernames_with_ids || 0, 
        success: j.success || 0, 
        failed: j.failed || 0
      });

      // Update batch session stats
      setIgBatchSession(prev => ({
        totalSuccess: prev.totalSuccess + (j.success || 0),
        totalFailed: prev.totalFailed + (j.failed || 0),
        processed: new Set([...prev.processed, ...(j.processed_usernames || [])])
      }));

      // Show message if provided
      if (j.message) {
        console.log('[Instagram Refresh]', j.message);
      }

      // AUTO-CONTINUE MODE: Automatically continue to next batch
      if (j.remaining > 0) {
        if (autoIGMode) {
          console.log(`[AUTO MODE IG] ${j.remaining} accounts remaining, continuing in 2 seconds with offset=${nextOffset}...`);
          // CRITICAL FIX: Pass nextOffset directly as parameter to avoid React state async issue
          setTimeout(() => {
            setIgOffset(nextOffset); // Update state for UI display
            runIGBatch(true, nextOffset); // Pass offset directly to avoid stale closure
          }, 2000);
        } else {
          setShowIgContinueDialog(true);
        }
      } else {
        setAutoIGMode(false); // Reset auto mode
        alert(`✅ Semua ${j.usernames_with_ids} akun Instagram berhasil di-refresh!\n\nSuccess: ${igBatchSession.totalSuccess + (j.success || 0)}\nFailed: ${igBatchSession.totalFailed + (j.failed || 0)}`);
        setIgOffset(0); // Reset for next full refresh
      }
    } catch (e: any) {
      setAutoIGMode(false); // Stop auto mode on error
      alert('Error: ' + (e?.message || 'Gagal refresh Instagram'));
    } finally {
      setRefreshingIG(false);
    }
  };

  // Smart batch refresh for TikTok with offset tracking
  const [refreshingTikTok, setRefreshingTikTok] = useState(false);
  const [tikTokProgress, setTikTokProgress] = useState<{current: number; total: number; success: number; failed: number} | null>(null);
  const [tikTokResults, setTikTokResults] = useState<any>(null);
  const [showTikTokContinueDialog, setShowTikTokContinueDialog] = useState(false);
  const [tikTokOffset, setTikTokOffset] = useState(0); // Track batch offset
  const [tikTokBatchSession, setTikTokBatchSession] = useState({
    totalSuccess: 0,
    totalFailed: 0,
    processed: new Set<string>()
  });
  const [autoTikTokMode, setAutoTikTokMode] = useState(false); // AUTO-CONTINUE MODE

  const runTikTokBatch = async (continueSession = false, customOffset?: number) => {
    if (!activeCampaignId) {
      alert('Tidak ada campaign aktif');
      return;
    }
    
    setRefreshingTikTok(true);
    setShowTikTokContinueDialog(false);
    
    if (!continueSession) {
      setTikTokOffset(0);
      setTikTokResults(null);
      setTikTokProgress(null);
      setTikTokBatchSession({ totalSuccess: 0, totalFailed: 0, processed: new Set<string>() });
    }

    try {
      // CRITICAL: Use customOffset from auto-continue to avoid React state async issue
      const currentOffset = customOffset !== undefined ? customOffset : (continueSession ? tikTokOffset : 0);
      console.log('[TikTok Refresh] Starting refresh for campaign:', activeCampaignId);
      console.log('[TikTok Refresh] Using offset:', currentOffset);
      console.log('[TikTok Refresh] Auto mode:', autoTikTokMode ? 'ENABLED (will process ALL batches)' : 'DISABLED (single batch)');
      
      const res = await fetch('/api/admin/tiktok/refresh-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          offset: currentOffset,
          include_details: true,
          auto_continue: autoTikTokMode // CRITICAL: Enable unlimited batch processing in Auto mode
        })
      });
      
      console.log('[TikTok Refresh] Response status:', res.status);
      console.log('[TikTok Refresh] Content-Type:', res.headers.get('content-type'));
      
      // Handle non-JSON responses (errors)
      const contentType = res.headers.get('content-type');
      let j: any;
      if (contentType && contentType.includes('application/json')) {
        j = await res.json();
        console.log('[TikTok Refresh] Response data:', j);
      } else {
        const text = await res.text();
        console.error('[TikTok Refresh] Non-JSON response:', text.substring(0, 500));
        throw new Error(`Server error (${res.status}): ${text.substring(0, 200)}`);
      }
      
      if (!res.ok) throw new Error(j?.error || 'Gagal refresh TikTok');

      // Update offset for next batch
      const nextOffset = j.next_offset || tikTokOffset;
      if (j.next_offset) {
        setTikTokOffset(j.next_offset);
      }
      
      setTikTokResults(j);
      setTikTokProgress({
        current: j.total_processed || 0, 
        total: j.total_usernames || 0, 
        success: j.success || 0, 
        failed: j.failed || 0
      });

      // Update batch session stats
      setTikTokBatchSession(prev => ({
        totalSuccess: prev.totalSuccess + (j.success || 0),
        totalFailed: prev.totalFailed + (j.failed || 0),
        processed: new Set([...prev.processed, ...(j.processed_usernames || [])])
      }));

      // Show message if provided
      if (j.message) {
        console.log('[TikTok Refresh]', j.message);
      }

      // AUTO-CONTINUE MODE: Automatically continue to next batch
      if (j.remaining > 0) {
        if (autoTikTokMode) {
          console.log(`[AUTO MODE] ${j.remaining} accounts remaining, continuing in 2 seconds with offset=${nextOffset}...`);
          // CRITICAL FIX: Pass nextOffset directly as parameter to avoid React state async issue
          setTimeout(() => {
            setTikTokOffset(nextOffset); // Update state for UI display
            runTikTokBatch(true, nextOffset); // Pass offset directly to avoid stale closure
          }, 2000);
        } else {
          setShowTikTokContinueDialog(true);
        }
      } else {
        setAutoTikTokMode(false); // Reset auto mode
        alert(`✅ Semua ${j.total_usernames} akun TikTok berhasil di-refresh!\n\nSuccess: ${tikTokBatchSession.totalSuccess + (j.success || 0)}\nFailed: ${tikTokBatchSession.totalFailed + (j.failed || 0)}`);
        setTikTokOffset(0); // Reset for next full refresh
      }
    } catch (e: any) {
      console.error('[TikTok Refresh] Error caught:', e);
      setAutoTikTokMode(false); // Stop auto mode on error
      alert('Error: ' + (e?.message || 'Gagal refresh TikTok'));
    } finally {
      setRefreshingTikTok(false);
    }
  };

  // Smart batch refresh for YouTube with offset tracking
  const [refreshingYouTube, setRefreshingYouTube] = useState(false);
  const [youTubeProgress, setYouTubeProgress] = useState<{current: number; total: number; success: number; failed: number} | null>(null);
  const [youTubeResults, setYouTubeResults] = useState<any>(null);
  const [showYouTubeContinueDialog, setShowYouTubeContinueDialog] = useState(false);
  const [youTubeOffset, setYouTubeOffset] = useState(0); // Track batch offset
  const [youTubeBatchSession, setYouTubeBatchSession] = useState({
    totalSuccess: 0,
    totalFailed: 0,
    processed: new Set<string>()
  });
  const [autoYouTubeMode, setAutoYouTubeMode] = useState(false); // AUTO-CONTINUE MODE

  const runYouTubeBatch = async (continueSession = false, customOffset?: number) => {
    
    setRefreshingYouTube(true);
    setShowYouTubeContinueDialog(false);
    
    if (!continueSession) {
      setYouTubeOffset(0);
      setYouTubeResults(null);
      setYouTubeProgress(null);
      setYouTubeBatchSession({ totalSuccess: 0, totalFailed: 0, processed: new Set<string>() });
    }

    try {
      // CRITICAL: Use customOffset from auto-continue to avoid React state async issue
      const currentOffset = customOffset !== undefined ? customOffset : (continueSession ? youTubeOffset : 0);
      console.log('[YouTube Refresh] Starting refresh');
      console.log('[YouTube Refresh] Using offset:', currentOffset);
      console.log('[YouTube Refresh] Auto mode:', autoYouTubeMode ? 'ENABLED (will process ALL batches)' : 'DISABLED (single batch)');
      
      const res = await fetch('/api/admin/youtube/refresh-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          offset: currentOffset,
          include_details: true,
          auto_continue: autoYouTubeMode // Enable unlimited batch processing in Auto mode
        })
      });
      
      console.log('[YouTube Refresh] Response status:', res.status);
      
      // Handle non-JSON responses (errors)
      const contentType = res.headers.get('content-type');
      let j: any;
      if (contentType && contentType.includes('application/json')) {
        j = await res.json();
      } else {
        const text = await res.text();
        throw new Error(`Server error (${res.status}): ${text.substring(0, 200)}`);
      }
      
      if (!res.ok) throw new Error(j?.error || 'Gagal refresh YouTube');

      // Update offset for next batch
      const nextOffset = j.next_offset || youTubeOffset;
      if (j.next_offset) {
        setYouTubeOffset(j.next_offset);
      }
      
      setYouTubeResults(j);
      setYouTubeProgress({
        current: j.total_processed || 0, 
        total: j.total_channels || 0, 
        success: j.success || 0, 
        failed: j.failed || 0
      });

      // Update batch session stats
      setYouTubeBatchSession(prev => ({
        totalSuccess: prev.totalSuccess + (j.success || 0),
        totalFailed: prev.totalFailed + (j.failed || 0),
        processed: new Set([...prev.processed, ...(j.processed_channels || [])])
      }));

      // AUTO-CONTINUE MODE: Automatically continue to next batch
      if (j.remaining > 0) {
        if (autoYouTubeMode) {
          console.log(`[AUTO MODE YT] ${j.remaining} channels remaining, continuing in 2 seconds with offset=${nextOffset}...`);
          setTimeout(() => {
            setYouTubeOffset(nextOffset); // Update state for UI display
            runYouTubeBatch(true, nextOffset); // Pass offset directly to avoid stale closure
          }, 2000);
        } else {
          setShowYouTubeContinueDialog(true);
        }
      } else {
        setAutoYouTubeMode(false); // Reset auto mode
        alert(`✅ Semua ${j.total_channels} channel YouTube berhasil di-refresh!\n\nSuccess: ${youTubeBatchSession.totalSuccess + (j.success || 0)}\nFailed: ${youTubeBatchSession.totalFailed + (j.failed || 0)}`);
        setYouTubeOffset(0); // Reset for next full refresh
      }
    } catch (e: any) {
      console.error('[YouTube Refresh] Error caught:', e);
      setAutoYouTubeMode(false); // Stop auto mode on error
      alert('Error: ' + (e?.message || 'Gagal refresh YouTube'));
    } finally {
      setRefreshingYouTube(false);
    }
  };

  return (
    <div className="p-3 sm:p-4 md:p-8 min-h-screen" style={{ colorScheme: 'dark' }}>
      {/* Header */}
      <div className="mb-6 sm:mb-8">
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-xl sm:text-2xl md:text-3xl font-semibold tracking-tight bg-gradient-to-r from-white to-white/70 bg-clip-text text-transparent">Manajemen Karyawan</h1>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowQuickAdd(true)} className="inline-flex items-center gap-2 rounded-xl px-3 sm:px-4 py-2 bg-white/5 border border-white/10 text-white/90 hover:bg-white/10 transition text-xs sm:text-sm">
              <FaPlus size={10} />
              <span>Add Username</span>
            </button>
            <button onClick={openModalForCreate} className="inline-flex items-center gap-2 rounded-xl px-3 sm:px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-lg shadow-emerald-600/20 text-xs sm:text-sm">
              <FaPlus size={10} />
              <span>Add Karyawan</span>
            </button>
          </div>
        </div>

        {/* Action bar */}
        <div className="flex flex-wrap items-center gap-2 glass rounded-xl px-3 py-2.5">
          <span className="text-xs text-white/40 font-medium mr-1 hidden sm:inline">Refresh</span>
          <button
            onClick={() => { setAutoTikTokMode(true); runTikTokBatch(false); }}
            disabled={refreshingTikTok}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition border ${
              autoTikTokMode ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300 animate-pulse' : 'bg-white/5 border-white/10 text-white/70 hover:text-white hover:bg-white/10'
            } disabled:opacity-50`}
            title="Refresh semua akun TikTok"
          >
            {autoTikTokMode ? '⚡ Syncing...' : 'TikTok'}
          </button>
          <button
            onClick={() => { setAutoIGMode(true); runIGBatch(false); }}
            disabled={refreshingIG}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition border ${
              autoIGMode ? 'bg-orange-600/20 border-orange-500/40 text-orange-300 animate-pulse' : 'bg-white/5 border-white/10 text-white/70 hover:text-white hover:bg-white/10'
            } disabled:opacity-50`}
            title="Refresh semua akun Instagram"
          >
            {autoIGMode ? '⚡ Syncing...' : 'Instagram'}
          </button>
          <button
            onClick={() => { setAutoYouTubeMode(true); runYouTubeBatch(false); }}
            disabled={refreshingYouTube}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition border ${
              autoYouTubeMode ? 'bg-red-600/20 border-red-500/40 text-red-300 animate-pulse' : 'bg-white/5 border-white/10 text-white/70 hover:text-white hover:bg-white/10'
            } disabled:opacity-50`}
            title="Refresh semua channel YouTube"
          >
            {autoYouTubeMode ? '⚡ Syncing...' : 'YouTube'}
          </button>

          <div className="w-px h-5 bg-white/10 mx-1 hidden sm:block" />

          <button
            onClick={runResolveIG}
            disabled={resolvingIG}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium bg-white/5 border border-white/10 text-white/70 hover:text-white hover:bg-white/10 transition disabled:opacity-50"
          >
            {resolvingIG ? 'Resolving...' : 'Resolve IG'}
          </button>
        </div>
      </div>

      {/* Progress Indicators */}
      {(igProgress || tikTokProgress || resolveMsg) && (
        <div className="mb-4 sm:mb-6 space-y-3">
          {igProgress && (
            <div className="glass rounded-xl border border-pink-500/30 p-3 sm:p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-lg sm:text-2xl">📸</span>
                  <h3 className="font-semibold text-white text-sm sm:text-base">Instagram Progress</h3>
                </div>
                <span className="text-xs sm:text-sm text-white/70">{igProgress.current} akun</span>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-3">
                <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-1.5 sm:p-2">
                  <div className="text-[10px] sm:text-xs text-green-300/70">Berhasil</div>
                  <div className="text-base sm:text-xl font-bold text-green-400">{igProgress.success}</div>
                </div>
                <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-1.5 sm:p-2">
                  <div className="text-[10px] sm:text-xs text-red-300/70">Gagal</div>
                  <div className="text-base sm:text-xl font-bold text-red-400">{igProgress.failed}</div>
                </div>
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-1.5 sm:p-2">
                  <div className="text-[10px] sm:text-xs text-emerald-300/70">Total</div>
                  <div className="text-base sm:text-xl font-bold text-emerald-400">{igProgress.total}</div>
                </div>
              </div>
              {igResults && (
                <div className="text-xs text-white/60 space-y-1">
                  <div>📊 Posts: {igResults.total_posts_inserted?.toLocaleString()} | Views: {igResults.total_views?.toLocaleString()} | Likes: {igResults.total_likes?.toLocaleString()}</div>
                  <div>⚡ Avg: {igResults.avg_duration_ms}ms/akun</div>
                </div>
              )}
            </div>
          )}
          {tikTokProgress && tikTokProgress.current > 0 && (
            <div className="glass rounded-xl border border-gray-500/30 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-2xl">🎵</span>
                  <h3 className="font-semibold text-white">TikTok Progress</h3>
                </div>
                <span className="text-lg font-bold text-green-400">✅ {tikTokProgress.success} akun</span>
              </div>
            </div>
          )}
          {youTubeProgress && youTubeProgress.current > 0 && (
            <div className="glass rounded-xl border border-red-500/30 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-2xl">▶️</span>
                  <h3 className="font-semibold text-white">YouTube Progress</h3>
                </div>
                <div className="text-right">
                   <div className="text-lg font-bold text-green-400">✅ {youTubeProgress.success}</div>
                   <div className="text-xs text-white/60">Total: {youTubeProgress.total}</div>
                </div>
              </div>
            </div>
          )}
          {resolveMsg && (
            <div className="glass rounded-xl border border-emerald-500/30 p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-2xl">🔍</span>
                <h3 className="font-semibold text-white">Resolve Instagram User IDs</h3>
              </div>
              <div className="text-sm text-white/80">{resolveMsg}</div>
            </div>
          )}
        </div>
      )}

      {/* Instagram Continue Dialog */}
      {showIgContinueDialog && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="glass border border-pink-500/30 p-4 sm:p-6 md:p-8 rounded-2xl max-w-lg w-full glow-border max-h-[90vh] overflow-y-auto">
            <div className="text-center mb-6">
              <div className="text-6xl mb-4">📸</div>
              <h2 className="text-2xl font-bold text-white mb-2">Batch Instagram Selesai!</h2>
              <p className="text-white/70">Ada akun Instagram yang belum ter-fetch.</p>
            </div>
            
            <div className="bg-white/5 rounded-xl p-4 mb-6 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Berhasil:</span>
                <span className="text-green-400 font-bold">{igBatchSession.totalSuccess} akun</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Gagal:</span>
                <span className="text-red-400 font-bold">{igBatchSession.totalFailed} akun</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Sudah Diproses:</span>
                <span className="text-emerald-400 font-bold">{igBatchSession.processed.size} akun</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Total Akun:</span>
                <span className="text-white font-bold">{igResults?.total_usernames || 0} akun</span>
              </div>
            </div>

            <p className="text-center text-white/80 mb-6">Lanjut fetch batch berikutnya?</p>
            
            <div className="flex gap-3">
              <button
                onClick={() => setShowIgContinueDialog(false)}
                className="flex-1 px-6 py-3 rounded-xl border border-white/20 text-white hover:bg-white/5 transition-all"
              >
                Selesai
              </button>
              <button
                onClick={() => runIGBatch(true)}
                className="flex-1 px-6 py-3 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 text-white font-semibold shadow-lg hover:shadow-xl transition-all"
              >
                Ya, Lanjutkan! 🚀
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TikTok Continue Dialog */}
      {showTikTokContinueDialog && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="glass border border-gray-500/30 p-4 sm:p-6 md:p-8 rounded-2xl max-w-lg w-full glow-border max-h-[90vh] overflow-y-auto">
            <div className="text-center mb-6">
              <div className="text-6xl mb-4">🎵</div>
              <h2 className="text-2xl font-bold text-white mb-2">Batch TikTok Selesai!</h2>
              <p className="text-white/70">Ada akun TikTok yang belum ter-fetch.</p>
            </div>
            
            <div className="bg-white/5 rounded-xl p-4 mb-6 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Berhasil:</span>
                <span className="text-green-400 font-bold">{tikTokBatchSession.totalSuccess} akun</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Gagal:</span>
                <span className="text-red-400 font-bold">{tikTokBatchSession.totalFailed} akun</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Sudah Diproses:</span>
                <span className="text-emerald-400 font-bold">{tikTokBatchSession.processed.size} akun</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Total Akun:</span>
                <span className="text-white font-bold">{tikTokResults?.total_usernames || 0} akun</span>
              </div>
            </div>

            <p className="text-center text-white/80 mb-6">Lanjut fetch batch berikutnya?</p>
            
            <div className="flex gap-3">
              <button
                onClick={() => setShowTikTokContinueDialog(false)}
                className="flex-1 px-6 py-3 rounded-xl border border-white/20 text-white hover:bg-white/5 transition-all"
              >
                Selesai
              </button>
              <button
                onClick={() => runTikTokBatch(true)}
                className="flex-1 px-6 py-3 rounded-xl bg-gradient-to-r from-gray-700 to-gray-900 text-white font-semibold shadow-lg hover:shadow-xl transition-all"
              >
                Ya, Lanjutkan! 🚀
              </button>
            </div>
          </div>
        </div>
      )}

      {/* YouTube Continue Dialog */}
      {showYouTubeContinueDialog && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="glass border border-red-500/30 p-4 sm:p-6 md:p-8 rounded-2xl max-w-lg w-full glow-border max-h-[90vh] overflow-y-auto">
            <div className="text-center mb-6">
              <div className="text-6xl mb-4">▶️</div>
              <h2 className="text-2xl font-bold text-white mb-2">Batch YouTube Selesai!</h2>
              <p className="text-white/70">Ada channel YouTube yang belum ter-fetch.</p>
            </div>
            
            <div className="bg-white/5 rounded-xl p-4 mb-6 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Berhasil:</span>
                <span className="text-green-400 font-bold">{youTubeBatchSession.totalSuccess} channel</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Gagal:</span>
                <span className="text-red-400 font-bold">{youTubeBatchSession.totalFailed} channel</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Sudah Diproses:</span>
                <span className="text-emerald-400 font-bold">{youTubeBatchSession.processed.size} channel</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-white/60">Total Channel:</span>
                <span className="text-white font-bold">{youTubeResults?.total_channels || 0} channel</span>
              </div>
            </div>

            <p className="text-center text-white/80 mb-6">Lanjut fetch batch berikutnya?</p>
            
            <div className="flex gap-3">
              <button
                onClick={() => setShowYouTubeContinueDialog(false)}
                className="flex-1 px-6 py-3 rounded-xl border border-white/20 text-white hover:bg-white/5 transition-all"
              >
                Selesai
              </button>
              <button
                onClick={() => runYouTubeBatch(true)}
                className="flex-1 px-6 py-3 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 text-white font-semibold shadow-lg hover:shadow-xl transition-all"
              >
                Ya, Lanjutkan! 🚀
              </button>
            </div>
          </div>
        </div>
      )}

      {backfillMsg && (
        <div className="mb-4 text-sm text-white/80">
          <div>{backfillMsg}</div>
          {backfillDetail && (
            <details className="mt-2">
              <summary className="cursor-pointer text-white/70">Lihat detail</summary>
              <pre className="mt-2 max-h-64 overflow-auto text-xs bg-black/40 p-3 rounded border border-white/10 text-white/80">{JSON.stringify(backfillDetail, null, 2)}</pre>
            </details>
          )}
        </div>
      )}

      {/* Edit Hadiah Leaderboard (Active Campaign) */}
      <div className="glass rounded-2xl border border-white/10 p-3 sm:p-4 md:p-6 mb-4 sm:mb-8">
        <div className="flex items-center justify-between mb-3 sm:mb-4">
          <h2 className="text-base sm:text-lg md:text-xl font-semibold bg-gradient-to-r from-white to-white/70 bg-clip-text text-transparent">Set Hadiah Juara</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm text-white/70 mb-1">Juara 1</label>
            <input type="number" value={isNaN(firstPrize) ? '' : firstPrize} onChange={e=>setFirstPrize(e.target.value === '' ? NaN : Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white" />
          </div>
          <div>
            <label className="block text-sm text-white/70 mb-1">Juara 2</label>
            <input type="number" value={isNaN(secondPrize) ? '' : secondPrize} onChange={e=>setSecondPrize(e.target.value === '' ? NaN : Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white" />
          </div>
          <div>
            <label className="block text-sm text-white/70 mb-1">Juara 3</label>
            <input type="number" value={isNaN(thirdPrize) ? '' : thirdPrize} onChange={e=>setThirdPrize(e.target.value === '' ? NaN : Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white" />
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={savePrizes} disabled={!activeCampaignId || savingPrizes} className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 text-white disabled:opacity-50">
            {savingPrizes ? 'Menyimpan…' : 'Simpan Hadiah'}
          </button>
        </div>
      </div>

      {loading && <p className="text-white/60">Memuat...</p>}

      <div className="glass rounded-2xl border border-white/10">
        <div className="p-3 sm:p-4 flex flex-wrap items-center gap-3">
          <input
            value={searchName}
            onChange={(e)=> setSearchName(e.target.value)}
            placeholder="Cari nama lengkap…"
            className="w-full max-w-xs px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white text-sm"
          />
          <div className="flex items-center gap-2 ml-auto text-xs text-white/60">
            <span>Deliverables:</span>
            <input type="date" value={delStart} onChange={e => setDelStart(e.target.value)} className="px-2 py-1 rounded-lg border border-white/10 bg-white/5 text-white text-xs" />
            <span>-</span>
            <input type="date" value={delEnd} onChange={e => setDelEnd(e.target.value)} className="px-2 py-1 rounded-lg border border-white/10 bg-white/5 text-white text-xs" />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-[640px] w-full">
            <thead>
              <tr className="text-left text-[10px] sm:text-xs uppercase tracking-wider text-white/60">
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">Nama Lengkap</th>
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">Deliverables</th>
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">Username</th>
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">TikTok</th>
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">Instagram</th>
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">YouTube</th>
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">Peran</th>
                <th className="px-2 sm:px-4 md:px-6 py-2 sm:py-3">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {users.filter(u => !searchName || String(u.full_name||'').toLowerCase().includes(searchName.toLowerCase())).map(user => (
                <tr key={user.id} className="border-t border-white/10 hover:bg-white/5">
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 whitespace-nowrap text-xs sm:text-sm text-white/90">
                    <div className="flex items-center gap-2 sm:gap-3">
                      {(user as any)?.profile_picture_url ? (
                        <img
                          src={(user as any).profile_picture_url}
                          alt={user.full_name}
                          className="w-8 h-8 sm:w-10 sm:h-10 rounded-full object-cover border border-white/20 cursor-pointer hover:border-white/40 transition-all flex-shrink-0"
                          onClick={() => {
                            setSelectedPictureUrl((user as any).profile_picture_url);
                            setShowPictureModal(true);
                          }}
                        />
                      ) : (
                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center border border-white/20 text-white/80 text-xs flex-shrink-0">—</div>
                      )}
                      <span className="truncate max-w-[100px] sm:max-w-none">{user.full_name}</span>
                    </div>
                  </td>
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 whitespace-nowrap">
                    {(() => {
                      const d = delMap.get(user.full_name || '');
                      const tt = d?.tiktok || 0;
                      const ig = d?.instagram || 0;
                      const yt = d?.youtube || 0;
                      const total = tt + ig + yt;
                      if (delLoading) return <div className="w-24 h-5 rounded-full bg-white/5 animate-pulse" />;
                      if (total === 0) return <span className="text-xs text-white/30">0</span>;
                      const w = 96; // px width of bar
                      const ttW = Math.round((tt / total) * w);
                      const igW = Math.round((ig / total) * w);
                      const ytW = w - ttW - igW;
                      return (
                        <div className="flex items-center gap-2 cursor-pointer group" onClick={() => setDelUser(user)} title="Klik untuk detail">
                          <div className="flex h-5 rounded-full overflow-hidden border border-white/10 group-hover:border-white/30 transition-all" style={{ width: w }}>
                            {ttW > 0 && <div style={{ width: ttW, backgroundColor: '#34d399' }} />}
                            {igW > 0 && <div style={{ width: igW, backgroundColor: '#f43f5e' }} />}
                            {ytW > 0 && <div style={{ width: ytW, backgroundColor: '#ef4444' }} />}
                          </div>
                          <span className="text-xs text-white/60 group-hover:text-white transition-colors">{total}</span>
                        </div>
                      );
                    })()}
                  </td>
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 whitespace-nowrap text-xs sm:text-sm text-white/70">{user.username}</td>
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 text-xs sm:text-sm text-white/70 max-w-[120px] truncate">{[user.tiktok_username, ...(((user as any).extra_tiktok_usernames)||[])].filter(Boolean).join(', ') || '-'}</td>
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 text-xs sm:text-sm text-white/70 max-w-[120px] truncate">{[((user as any).instagram_username), ...(((user as any).extra_instagram_usernames)||[])].filter(Boolean).join(', ') || '-'}</td>
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 text-xs sm:text-sm text-white/70 max-w-[120px] truncate">{[user.youtube_channel_id, ...(user.extra_youtube_channel_ids||[])].filter(Boolean).join(', ') || '-'}</td>
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 whitespace-nowrap text-xs sm:text-sm">
                    <span className={`px-2 inline-flex text-[10px] sm:text-xs leading-5 font-semibold rounded-full border ${
                      user.role === 'admin'
                        ? 'border-red-500/30 text-red-300 bg-red-500/10'
                        : 'border-emerald-500/30 text-emerald-300 bg-emerald-500/10'
                    }`}>
                      {user.role === 'super_admin' ? 'super admin' : user.role === 'leader' ? 'karyawan' : user.role}
                    </span>
                  </td>
                  <td className="px-2 sm:px-4 md:px-6 py-2 sm:py-4 whitespace-nowrap text-sm font-medium">
                    <button onClick={() => openModalForEdit(user)} className="text-emerald-300 hover:text-emerald-200 mr-2 sm:mr-4">
                      <FaEdit />
                    </button>
                    <button onClick={() => handleDelete(user.id)} className="text-red-300 hover:text-red-200">
                      <FaTrash />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Campaign Participants */}
      <div className="glass rounded-2xl p-4 sm:p-6 mt-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold text-white/90">Username Terdaftar</h2>
            {cpCampaignName && <p className="text-xs text-white/40 mt-0.5">Campaign: {cpCampaignName}</p>}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={cpSearch}
              onChange={(e) => setCpSearch(e.target.value)}
              placeholder="Cari username..."
              className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 text-white placeholder:text-white/30 text-sm w-40"
            />
            <div className="flex rounded-lg border border-white/10 overflow-hidden">
              {(['all', 'tiktok', 'instagram', 'youtube'] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => setCpFilter(p)}
                  className={`px-2.5 py-1.5 text-xs font-medium transition ${
                    cpFilter === p ? 'bg-emerald-600/30 text-emerald-300' : 'bg-white/5 text-white/50 hover:text-white/80'
                  }`}
                >
                  {p === 'all' ? 'Semua' : p === 'tiktok' ? 'TT' : p === 'instagram' ? 'IG' : 'YT'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {cpLoading ? (
          <div className="text-center py-8 text-white/40 text-sm">Memuat...</div>
        ) : (() => {
          const filtered = cpList
            .filter(p => cpFilter === 'all' || p.platform === cpFilter)
            .filter(p => !cpSearch || p.username.toLowerCase().includes(cpSearch.toLowerCase()));

          const platformBadge = (platform: string) => {
            const styles: Record<string, string> = {
              tiktok: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
              instagram: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
              youtube: 'bg-red-500/15 text-red-400 border-red-500/30',
            };
            return styles[platform] || 'bg-white/10 text-white/60 border-white/20';
          };

          // Group by username to show unique entries with platform badges
          const grouped = new Map<string, { platforms: string[]; created_at: string }>();
          for (const p of filtered) {
            const existing = grouped.get(p.username);
            if (existing) {
              if (!existing.platforms.includes(p.platform)) existing.platforms.push(p.platform);
            } else {
              grouped.set(p.username, { platforms: [p.platform], created_at: p.created_at });
            }
          }

          if (grouped.size === 0) {
            return <div className="text-center py-8 text-white/40 text-sm">Belum ada username terdaftar</div>;
          }

          return (
            <>
              <div className="text-xs text-white/30 mb-3">{grouped.size} username ({filtered.length} total entries)</div>
              <div className="flex flex-wrap gap-2">
                {Array.from(grouped.entries()).map(([username, data]) => (
                  <div key={username} className="group inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/8 px-2.5 py-1.5 transition">
                    {data.platforms.map(pl => (
                      <span key={pl} className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${platformBadge(pl)}`}>
                        {pl === 'tiktok' ? 'TT' : pl === 'instagram' ? 'IG' : 'YT'}
                      </span>
                    ))}
                    <span className="text-sm text-white/80">{username}</span>
                    <button
                      onClick={() => {
                        for (const pl of data.platforms) removeCampaignParticipant(pl, username);
                      }}
                      className="opacity-0 group-hover:opacity-100 ml-0.5 text-white/30 hover:text-red-400 transition"
                      title="Hapus dari campaign"
                    >
                      <FaTimes size={10} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          );
        })()}
      </div>

      {/* Deliverables Detail Popup */}
      {delUser && (() => {
        const d = delMap.get(delUser.full_name || '');
        const tt = d?.tiktok || 0;
        const ig = d?.instagram || 0;
        const yt = d?.youtube || 0;
        const total = tt + ig + yt;
        return (
          <div className="fixed inset-0 bg-black/70 flex justify-center items-center z-50 p-4" onClick={() => setDelUser(null)}>
            <div className="glass border border-white/10 p-5 sm:p-6 rounded-2xl w-full max-w-sm glow-border" onClick={e => e.stopPropagation()}>
              <div className="flex justify-between items-center mb-5">
                <h2 className="text-lg font-semibold text-white">{delUser.full_name}</h2>
                <button onClick={() => setDelUser(null)} className="text-white/60 hover:text-white"><FaTimes size={18} /></button>
              </div>
              <div className="text-center text-white/50 text-xs mb-4">
                {delStart} &mdash; {delEnd} &middot; Total: <span className="text-white font-bold text-sm">{total}</span> video
              </div>
              {total > 0 ? (
                <div style={{ height: 200 }}>
                  <Bar
                    data={{
                      labels: ['TikTok', 'Instagram', 'YouTube'],
                      datasets: [{
                        data: [tt, ig, yt],
                        backgroundColor: ['#34d399', '#f43f5e', '#ef4444'],
                        borderRadius: 6,
                        barThickness: 40,
                      }],
                    }}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        y: { beginAtZero: true, ticks: { color: 'rgba(255,255,255,0.6)', stepSize: 1 }, grid: { color: 'rgba(255,255,255,0.06)' } },
                        x: { ticks: { color: 'rgba(255,255,255,0.8)', font: { size: 12 } }, grid: { display: false } },
                      },
                    }}
                  />
                </div>
              ) : (
                <p className="text-center text-white/40 text-sm py-8">Tidak ada data di rentang ini.</p>
              )}
              <div className="flex justify-around mt-4 text-center">
                <div><div className="text-[#34d399] font-bold text-xl">{tt}</div><div className="text-white/50 text-xs">TikTok</div></div>
                <div><div className="text-[#f43f5e] font-bold text-xl">{ig}</div><div className="text-white/50 text-xs">Instagram</div></div>
                <div><div className="text-[#ef4444] font-bold text-xl">{yt}</div><div className="text-white/50 text-xs">YouTube</div></div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Profile Picture Modal */}
      {showPictureModal && selectedPictureUrl && (
        <div className="fixed inset-0 bg-black/80 flex justify-center items-center z-50 p-4" onClick={() => setShowPictureModal(false)}>
          <div className="relative max-w-2xl max-h-screen" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setShowPictureModal(false)}
              className="absolute -top-10 -right-2 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-all z-10"
            >
              <FaTimes size={24} />
            </button>
            <img
              src={selectedPictureUrl}
              alt="Profile Picture"
              className="w-full h-full object-contain rounded-xl border border-white/20"
            />
          </div>
        </div>
      )}

      {/* Quick Add Username Modal */}
      {showQuickAdd && (
        <div className="fixed inset-0 bg-black/60 flex justify-center items-center z-50 p-4" onClick={() => { setShowQuickAdd(false); setQuickResults([]); }}>
          <div className="glass border border-white/10 p-6 sm:p-8 rounded-2xl w-full max-w-md glow-border" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-semibold bg-gradient-to-r from-white to-white/70 bg-clip-text text-transparent">Add Username</h2>
              <button type="button" onClick={() => { setShowQuickAdd(false); setQuickResults([]); }} className="text-white/60 hover:text-white">
                <FaTimes size={20} />
              </button>
            </div>
            <p className="text-sm text-white/50 mb-4">Tambahkan username langsung ke semua campaign tanpa perlu buat akun karyawan dulu.</p>

            <div className="mb-4">
              <label className="block text-sm font-medium text-white/80 mb-1">Platform</label>
              <div className="flex gap-2">
                {(['tiktok', 'instagram', 'youtube'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setQuickPlatform(p)}
                    className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
                      quickPlatform === p
                        ? 'bg-emerald-600 text-white border border-emerald-400/50'
                        : 'bg-white/5 text-white/60 border border-white/10 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {p === 'tiktok' ? 'TikTok' : p === 'instagram' ? 'Instagram' : 'YouTube'}
                  </button>
                ))}
              </div>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-white/80 mb-1">
                {quickPlatform === 'youtube' ? 'Channel ID / Username' : 'Username'}
              </label>
              <input
                type="text"
                value={quickUsername}
                onChange={(e) => setQuickUsername(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleQuickAdd(); } }}
                placeholder={quickPlatform === 'youtube' ? '@username atau UCxxxxxx' : '@username'}
                className="w-full px-4 py-2 rounded-xl border border-white/10 bg-white/5 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
              />
              <div className="text-xs text-white/40 mt-1">Tanpa @ juga bisa, otomatis dinormalisasi.</div>
            </div>

            {quickPlatform === 'tiktok' && groupsList.length > 0 && (
              <div className="mb-4">
                <label className="block text-sm font-medium text-white/80 mb-1">Tambah ke Group <span className="text-white/40">(opsional)</span></label>
                <select
                  value={quickGroupId}
                  onChange={(e) => setQuickGroupId(e.target.value)}
                  className="w-full px-4 py-2 rounded-xl border border-white/10 bg-white/5 text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/50 appearance-none"
                >
                  <option value="" className="bg-gray-900">Tidak ada (campaign saja)</option>
                  {groupsList.map(g => (
                    <option key={g.id} value={g.id} className="bg-gray-900">{g.name}</option>
                  ))}
                </select>
              </div>
            )}

            {quickResults.length > 0 && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
                {quickResults.map((r, i) => (
                  <p key={i} className={`text-sm ${r.startsWith('Error') ? 'text-red-300' : 'text-emerald-300'}`}>{r}</p>
                ))}
              </div>
            )}

            <button
              onClick={handleQuickAdd}
              disabled={quickLoading || !quickUsername.trim()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 bg-gradient-to-r from-violet-600 to-purple-500 text-white disabled:opacity-50 transition shadow-lg shadow-violet-600/20"
            >
              {quickLoading ? 'Menambahkan...' : 'Tambahkan Username'}
            </button>
          </div>
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 bg-black/60 flex justify-center items-center z-50 p-4" onClick={closeModal}>
          <div className="glass border border-white/10 p-4 sm:p-6 md:p-8 rounded-2xl w-full max-w-2xl glow-border max-h-[90vh] overflow-y-auto" onClick={(e)=>e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4 sm:mb-6">
              <h2 className="text-lg sm:text-xl md:text-2xl font-semibold bg-gradient-to-r from-white to-white/70 bg-clip-text text-transparent">{isEditing ? 'Edit Karyawan' : 'Add Karyawan Baru'}</h2>
              <button type="button" onClick={closeModal} className="text-white/60 hover:text-white">
                <FaTimes size={20} />
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              {error && <p className="text-red-300 bg-red-500/10 border border-red-500/30 p-3 rounded-md mb-4">{error}</p>}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                {/* Kolom Kiri */}
                <div>
                  {/* Avatar uploader */}
                  <div className="flex items-center gap-3 mb-4">
                    <div className="relative">
                      { (currentUser as any)?.profile_picture_url ? (
                        <img src={(currentUser as any).profile_picture_url as any} alt="Avatar" className="w-16 h-16 rounded-full object-cover border border-white/20" />
                      ) : (
                        <div className="w-16 h-16 rounded-full bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center border border-white/20">
                          <FiUser className="text-white" />
                        </div>
                      ) }
                      <button
                        type="button"
                        onClick={() => avatarInputRef.current?.click()}
                        className="absolute -bottom-2 -right-2 p-2 rounded-full bg-emerald-600 text-white border-2 border-gray-900 hover:bg-emerald-700 disabled:opacity-50"
                        disabled={uploadingAvatar}
                        title="Upload foto profil"
                      >
                        {uploadingAvatar ? <div className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <FiUpload size={12} />}
                      </button>
                      <input ref={avatarInputRef} className="hidden" type="file" accept="image/jpeg,image/jpg,image/png,image/gif,image/webp" onChange={handleAdminAvatarSelect} />
                    </div>
                    <div className="text-xs text-white/50">Klik icon untuk upload foto (max 5MB)</div>
                  </div>
                  <h3 className="font-semibold text-lg mb-4 border-b border-white/10 pb-2 text-white/80">Info Akun</h3>
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-white/80 mb-1">Nama Lengkap</label>
                    <input type="text" name="full_name" value={currentUser?.full_name || ''} onChange={handleInputChange} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white" required />
                  </div>
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-white/80 mb-1">Username</label>
                    <input type="text" name="username" value={currentUser?.username || ''} onChange={handleInputChange} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white" required />
                  </div>
                  {!isEditing && (
                     <div className="mb-4">
                        <label className="block text-sm font-medium text-white/80 mb-1">Email</label>
                        <input type="email" name="email" value={currentUser?.email || ''} onChange={handleInputChange} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white" required={!isEditing} disabled={isEditing} />
                    </div>
                  )}
                  {/* Password field */}
                  {isEditing ? (
                    <div className="mb-4">
                      <label className="block text-sm font-medium text-white/80 mb-1">Password</label>
                      {!showPasswordField ? (
                        <div>
                          <button type="button" onClick={()=>{ setShowPasswordField(true); setPassword(''); }} className="px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white/80 hover:text-white">Edit Password</button>
                          <div className="text-xs text-white/40 mt-1">Klik untuk mengubah password karyawan ini.</div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <input type="password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white placeholder:text-white/40" placeholder="Masukkan password baru" />
                          <button type="button" onClick={()=>{ setShowPasswordField(false); setPassword(''); }} className="px-3 py-2 rounded-xl border border-white/10 text-white/80 hover:bg-white/5">Batal</button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mb-4">
                      <label className="block text-sm font-medium text-white/80 mb-1">Password</label>
                      <input type="password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white placeholder:text-white/40" placeholder="" required />
                    </div>
                  )}
                   <div className="mb-4">
                    <label className="block text-sm font-medium text-white/80 mb-1">Peran</label>
                    <div className="relative">
                      <select
                        name="role"
                        value={currentUser?.role || 'karyawan'}
                        onChange={handleInputChange}
                        className="w-full pr-10 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white placeholder:text-white/40 appearance-none focus:outline-none focus:ring-2 focus:ring-white/20"
                      >
                        <option className="bg-gray-900 text-white" value="karyawan">Karyawan</option>
                        <option className="bg-gray-900 text-white" value="admin">Admin</option>
                      </select>
                      <svg className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/70" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                        <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.21 8.29a.75.75 0 01.02-1.08z" clipRule="evenodd" />
                      </svg>
                    </div>
                  </div>
                </div>
                {/* Kolom Kanan */}
                <div>
                  <h3 className="font-semibold text-lg mb-4 border-b border-white/10 pb-2 text-white/80">Username TikTok</h3>
                  <div className="mb-1 flex flex-wrap gap-2">
                    {tikTags.map((t,idx)=> (
                      <span key={`${t}-${idx}`} className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border border-white/15 bg-white/10 text-white/90 text-xs">
                        @{t}
                        <button type="button" onClick={()=> setTikTags(tikTags.filter((x,i)=>i!==idx))} className="text-white/70 hover:text-white">×</button>
                      </span>
                    ))}
                  </div>
                  <div className="mb-4 flex items-center gap-2">
                    <input
                      type="text"
                      value={tikInput}
                      onChange={(e)=> setTikInput(e.target.value)}
                      onKeyDown={(e)=>{
                        if (e.key==='Enter' || e.key===',') {
                          e.preventDefault();
                          const val = tikInput.trim().replace(/^@/, '').toLowerCase();
                          if (val) setTikTags(prev=> Array.from(new Set([...prev, val])));
                          setTikInput('');
                        }
                      }}
                      placeholder="Ketik username lalu Enter"
                      className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white"
                    />
                  </div>
                  <div className="text-xs text-white/50 mb-4">Tekan Enter untuk menambah. Yang pertama dianggap utama.</div>

                  <h3 className="font-semibold text-lg mb-2 border-b border-white/10 pb-2 text-white/80 mt-2">Username Instagram</h3>
                  <div className="mb-1 flex flex-wrap gap-2">
                    {igTags.map((t,idx)=> (
                      <span key={`${t}-${idx}`} className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border border-white/15 bg-white/10 text-white/90 text-xs">
                        @{t}
                        <button type="button" onClick={()=> setIgTags(igTags.filter((x,i)=>i!==idx))} className="text-white/70 hover:text-white">×</button>
                      </span>
                    ))}
                  </div>
                  <div className="mb-4 flex items-center gap-2">
                    <input
                      type="text"
                      value={igInput}
                      onChange={(e)=> setIgInput(e.target.value)}
                      onKeyDown={(e)=>{
                        if (e.key==='Enter' || e.key===',') {
                          e.preventDefault();
                          const val = igInput.trim().replace(/^@/, '').toLowerCase();
                          if (val) setIgTags(prev=> Array.from(new Set([...prev, val])));
                          setIgInput('');
                        }
                      }}
                      placeholder="Ketik username IG lalu Enter"
                      className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white"
                    />
                  </div>
                  <div className="text-xs text-white/50">Tekan Enter untuk menambah. Yang pertama dianggap utama.</div>

                  <h3 className="font-semibold text-lg mb-2 border-b border-white/10 pb-2 text-white/80 mt-4">Username YouTube</h3>
                  <div className="mb-1 flex flex-wrap gap-2">
                    {ytTags.map((t,idx)=> (
                      <span key={`${t}-${idx}`} className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border border-white/15 bg-white/10 text-white/90 text-xs">
                        {t}
                        <button type="button" onClick={()=> setYtTags(ytTags.filter((x,i)=>i!==idx))} className="text-white/70 hover:text-white">×</button>
                      </span>
                    ))}
                  </div>
                  <div className="mb-4 flex items-center gap-2">
                    <input
                      type="text"
                      value={ytInput}
                      onChange={(e)=> setYtInput(e.target.value)}
                      onKeyDown={(e)=>{
                        if (e.key==='Enter' || e.key===',') {
                          e.preventDefault();
                          const val = ytInput.trim().replace(/^@/, '');
                          if (val) setYtTags(prev=> Array.from(new Set([...prev, val])));
                          setYtInput('');
                        }
                      }}
                      placeholder="Ketik Username YouTube (@...) lalu Enter"
                      className="w-full px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-white"
                    />
                  </div>
                  <div className="text-xs text-white/50">Tekan Enter untuk menambah. Masukkan Username (contoh: @jokowi).</div>
                </div>
              </div>
              <div className="mt-4 sm:mt-8 flex justify-end gap-3">
                <button type="button" onClick={closeModal} className="px-4 py-2 rounded-xl border border-white/10 text-white/80 hover:bg-white/5">Batal</button>
                <button type="submit" className="inline-flex items-center gap-2 rounded-xl px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-lg shadow-emerald-600/20">{isEditing ? 'Simpan Perubahan' : 'Buat Karyawan'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
