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

export async function GET() {
  const supabase = await createSSR();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data: me } = await supabase.from('users').select('role').eq('id', user.id).single();
  if (me?.role !== 'admin' && me?.role !== 'super_admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const admin = adminClient();

  try {
    // Get active campaign (latest)
    const { data: campaigns } = await admin
      .from('campaigns')
      .select('id, name')
      .order('created_at', { ascending: false })
      .limit(1);

    const campaign = campaigns?.[0];
    if (!campaign) return NextResponse.json({ campaignId: null, participants: [] });

    // Fetch all platform participants
    const [ttRes, igRes, ytRes] = await Promise.all([
      admin.from('campaign_participants').select('tiktok_username, created_at').eq('campaign_id', campaign.id),
      admin.from('campaign_instagram_participants').select('instagram_username, created_at').eq('campaign_id', campaign.id),
      admin.from('campaign_youtube_participants').select('youtube_channel_id, created_at').eq('campaign_id', campaign.id),
    ]);

    // Merge into unified list
    const participants: { platform: string; username: string; created_at: string }[] = [];

    for (const row of ttRes.data || []) {
      participants.push({ platform: 'tiktok', username: row.tiktok_username, created_at: row.created_at });
    }
    for (const row of igRes.data || []) {
      participants.push({ platform: 'instagram', username: row.instagram_username, created_at: row.created_at });
    }
    for (const row of ytRes.data || []) {
      participants.push({ platform: 'youtube', username: row.youtube_channel_id, created_at: row.created_at });
    }

    // Sort by created_at desc
    participants.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    return NextResponse.json({
      campaignId: campaign.id,
      campaignName: campaign.name,
      participants,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const supabase = await createSSR();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data: me } = await supabase.from('users').select('role').eq('id', user.id).single();
  if (me?.role !== 'admin' && me?.role !== 'super_admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { platform, username, campaignId } = await req.json();
  if (!platform || !username || !campaignId) {
    return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
  }

  const admin = adminClient();

  try {
    if (platform === 'tiktok') {
      await admin.from('campaign_participants').delete()
        .eq('campaign_id', campaignId).eq('tiktok_username', username);
    } else if (platform === 'instagram') {
      await admin.from('campaign_instagram_participants').delete()
        .eq('campaign_id', campaignId).eq('instagram_username', username);
    } else if (platform === 'youtube') {
      await admin.from('campaign_youtube_participants').delete()
        .eq('campaign_id', campaignId).eq('youtube_channel_id', username);
    }

    return NextResponse.json({ success: true });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
