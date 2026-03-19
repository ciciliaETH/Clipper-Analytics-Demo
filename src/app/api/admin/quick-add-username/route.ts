import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSSR } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function POST(req: Request) {
  const supabase = await createSSR();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data: me } = await supabase.from('users').select('role').eq('id', user.id).single();
  if (me?.role !== 'admin' && me?.role !== 'super_admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json();
  const platform = body.platform as string;
  const rawUsername = (body.username || '').trim().replace(/^@/, '').toLowerCase();
  const groupId = body.groupId as string | undefined;

  if (!rawUsername) return NextResponse.json({ error: 'Username wajib diisi' }, { status: 400 });
  if (!['tiktok', 'instagram', 'youtube'].includes(platform)) {
    return NextResponse.json({ error: 'Platform harus tiktok, instagram, atau youtube' }, { status: 400 });
  }

  const admin = adminClient();
  const results: string[] = [];

  try {
    // 1. Always add to analytics_tracked_accounts (works without campaigns)
    if (platform === 'tiktok' || platform === 'instagram') {
      await admin
        .from('analytics_tracked_accounts')
        .upsert({ platform, username: rawUsername }, { onConflict: 'platform,username' });
      results.push('Ditambahkan ke analytics tracking');
    }

    // 2. Add to campaigns (if any exist)
    const { data: campaigns } = await admin
      .from('campaigns')
      .select('id')
      .order('created_at', { ascending: false });

    const campaignIds = (campaigns || []).map(c => c.id);

    if (campaignIds.length > 0) {
      if (platform === 'tiktok') {
        for (const cid of campaignIds) {
          await admin
            .from('campaign_participants')
            .upsert({ campaign_id: cid, tiktok_username: rawUsername }, { onConflict: 'campaign_id,tiktok_username' });
        }
        results.push(`Ditambahkan ke ${campaignIds.length} campaign`);
      }

      if (platform === 'instagram') {
        for (const cid of campaignIds) {
          await admin
            .from('campaign_instagram_participants')
            .upsert(
              { campaign_id: cid, instagram_username: rawUsername },
              { onConflict: 'campaign_id,instagram_username', ignoreDuplicates: true }
            );
        }
        results.push(`Ditambahkan ke ${campaignIds.length} campaign`);
      }

      if (platform === 'youtube') {
        for (const cid of campaignIds) {
          await admin
            .from('campaign_youtube_participants')
            .upsert(
              { campaign_id: cid, youtube_channel_id: rawUsername },
              { onConflict: 'campaign_id,youtube_channel_id', ignoreDuplicates: true }
            );
        }
        results.push(`Ditambahkan ke ${campaignIds.length} campaign`);
      }
    } else {
      results.push('Tidak ada campaign aktif (tetap masuk analytics)');
    }

    // 3. Add to group if specified (TikTok only - group_participants only supports TikTok)
    if (groupId && platform === 'tiktok') {
      await admin
        .from('group_participants')
        .upsert(
          { group_id: groupId, tiktok_username: rawUsername },
          { onConflict: 'group_id,tiktok_username', ignoreDuplicates: true }
        );
      results.push('Ditambahkan ke group');
    }

    return NextResponse.json({
      success: true,
      platform,
      username: rawUsername,
      results,
    });
  } catch (e: any) {
    console.error('[quick-add-username]', e);
    return NextResponse.json({ error: e.message || 'Gagal menambahkan username' }, { status: 500 });
  }
}
