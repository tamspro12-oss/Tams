import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.78.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface SubUser {
  id?: string;
  user_id?: string;
  main_user_id: string;
  agency_id: string;
  sub_id_code?: string;
  permissions: any;
  is_active?: boolean;
  email?: string;
  password?: string;
  full_name?: string;
}

const ORPHAN_CHECK_TABLES = [
  'profiles',
  'sub_users',
  'booking_invoices',
  'parties',
  'payment_vouchers',
  'clients',
  'vendors',
  'expenses',
  'transactions',
  'central_journal_entries',
  'refunds',
  'quotations',
  'queries',
  'agency_banks',
  'vouchers',
  'reminders',
] as const;

async function cleanupOrphanAgencyIfUnused(
  supabaseAdmin: any,
  candidateAgencyId: string | null | undefined,
  keepAgencyId: string | null | undefined
): Promise<void> {
  if (!candidateAgencyId || candidateAgencyId === keepAgencyId) return;
  try {
    for (const table of ORPHAN_CHECK_TABLES) {
      const { count, error } = await supabaseAdmin
        .from(table)
        .select('id', { head: true, count: 'exact' })
        .eq('agency_id', candidateAgencyId);
      if (error || (count ?? 0) > 0) {
        console.warn(
          `[manage-sub-users] Skipping orphan agency cleanup (${candidateAgencyId}): table=${table}, count=${count}, error=${error?.message}`
        );
        return;
      }
    }

    const { error: counterErr } = await supabaseAdmin
      .from('agency_counters')
      .delete()
      .eq('agency_id', candidateAgencyId);
    if (counterErr) {
      console.warn(`[manage-sub-users] Failed deleting agency_counters for ${candidateAgencyId}:`, counterErr);
      return;
    }

    const { error: agencyErr } = await supabaseAdmin
      .from('agencies')
      .delete()
      .eq('id', candidateAgencyId);
    if (agencyErr) {
      console.warn(`[manage-sub-users] Failed deleting orphan agency ${candidateAgencyId}:`, agencyErr);
    }
  } catch (err) {
    console.warn(`[manage-sub-users] Exception during orphan agency cleanup (${candidateAgencyId}):`, err);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      {
        global: {
          headers: { Authorization: req.headers.get('Authorization')! },
        },
      }
    );

    const { data: { user }, error: userError } = await supabaseClient.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { action, sub_user_id, data } = await req.json();

    console.log(`[manage-sub-users] Action: ${action}, User: ${user.id}`);

    // Service role client for privileged operations (RLS bypass) — used only
    // after we validate the caller's authorization server-side.
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // Strict RBAC check via public.user_roles table (role = 'super_admin')
    const { data: roleRow, error: roleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .eq('role', 'super_admin')
      .maybeSingle();

    const isSuperAdmin = !roleError && roleRow?.role === 'super_admin';

    // Look up the caller's own agency_id server-side. This is the ONLY value
    // we trust for scoping — never accept agency_id from the client body.
    const { data: callerProfile } = await supabaseAdmin
      .from('profiles')
      .select('agency_id')
      .eq('id', user.id)
      .maybeSingle();
    const callerAgencyId = callerProfile?.agency_id ?? null;

    // Sub-users cannot manage other sub-users (strictly agency owners or super admins)
    const { data: callerSubRow } = await supabaseAdmin
      .from('sub_users')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();
    const callerIsSubUser = Boolean(callerSubRow?.id);

    if (!isSuperAdmin && callerIsSubUser && ['create', 'update', 'delete'].includes(action)) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: Only the main agency account holder can manage sub-users' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    switch (action) {
      case 'list': {
        // Use service role for Super Admin to bypass RLS, still scoped to own account's sub-users
        const queryClient = isSuperAdmin ? supabaseAdmin : supabaseClient;

        const query = queryClient
          .from('sub_users')
          .select(`
          *,
          agencies(name)
        `)
          .eq('main_user_id', user.id);

        const { data: subUsers, error } = await query.order('created_at', { ascending: false });

        if (error) throw error;

        const userIds = (subUsers || []).map((s: any) => s.user_id).filter(Boolean);
        const profileMap = new Map<string, { full_name: string | null }>();
        if (userIds.length > 0) {
          const { data: profiles } = await supabaseAdmin
            .from('profiles')
            .select('id, full_name')
            .in('id', userIds);
          for (const p of profiles || []) {
            profileMap.set(p.id, { full_name: p.full_name ?? null });
          }
        }

        const enrichedSubUsers = (subUsers || []).map((s: any) => ({
          ...s,
          profiles: profileMap.get(s.user_id) ?? { full_name: null },
        }));

        return new Response(JSON.stringify({ sub_users: enrichedSubUsers }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      case 'get-count': {
        const { data: count, error } = await supabaseClient
          .rpc('count_sub_users', { _main_user_id: user.id });

        if (error) {
          return new Response(JSON.stringify({ error: 'Could not verify sub-user limit' }), {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }

        return new Response(JSON.stringify({ count }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      case 'create': {
        const { email, password, full_name, permissions } = data as SubUser;

        // Ignore any client-supplied agency_id. The sub-user is always
        // created inside the caller's own agency (super-admins would need
        // a different, explicit admin-only path).
        if (!callerAgencyId) {
          return new Response(
            JSON.stringify({ error: 'Forbidden: caller has no agency' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        const agency_id = callerAgencyId;

        // Check limit (max 2 Sub IDs per Main ID)
        if (!isSuperAdmin) {
          const { data: count, error: countError } = await supabaseClient
            .rpc('count_sub_users', { _main_user_id: user.id });

          if (countError) {
            return new Response(JSON.stringify({ error: 'Could not verify sub-user limit' }), {
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            });
          }

          if ((count ?? 0) >= 2) {
            return new Response(JSON.stringify({ error: 'Maximum 2 Sub Users allowed' }), {
              status: 400,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            });
          }
        }

        // Verify agency exists server-side.
        const { data: agency, error: agencyError } = await supabaseAdmin
          .from('agencies')
          .select('name')
          .eq('id', agency_id)
          .maybeSingle();

        if (agencyError || !agency) {
          return new Response(
            JSON.stringify({ error: 'Forbidden: invalid agency' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const { data: newUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name },
        });

        if (createError) throw createError;

        const { data: triggerProfile } = await supabaseAdmin
          .from('profiles')
          .select('agency_id')
          .eq('id', newUser.user.id)
          .maybeSingle();
        const triggerAgencyId = triggerProfile?.agency_id ?? null;

        try {
          // Upsert profile (handle_new_user trigger may have already created it)
          const { error: profileError } = await supabaseAdmin
            .from('profiles')
            .upsert(
              {
                id: newUser.user.id,
                agency_id,
                full_name,
              },
              { onConflict: 'id' }
            );

          if (profileError) throw profileError;

          // Create sub_user record (sub_id_code omitted so DB BEFORE INSERT trigger assigns atomic sequential code)
          const { data: subUser, error: subUserError } = await supabaseAdmin
            .from('sub_users')
            .insert({
              user_id: newUser.user.id,
              main_user_id: user.id,
              agency_id,
              permissions,
            })
            .select()
            .single();

          if (subUserError) throw subUserError;

          await cleanupOrphanAgencyIfUnused(supabaseAdmin, triggerAgencyId, agency_id);

          console.log(`[manage-sub-users] Created Sub ID: ${subUser?.sub_id_code}`);

          return new Response(JSON.stringify({ sub_user: subUser }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        } catch (creationErr) {
          // Roll back auth user on partial failure so no orphaned auth account remains
          await supabaseAdmin.auth.admin.deleteUser(newUser.user.id).catch(() => {});
          await cleanupOrphanAgencyIfUnused(supabaseAdmin, triggerAgencyId, agency_id);
          throw creationErr;
        }
      }

      case 'update': {
        const { permissions, is_active } = data;

        // Use service role for Super Admin to bypass RLS; scope strictly by agency for agency owners
        const updateClient = isSuperAdmin ? supabaseAdmin : supabaseClient;
        let updateQuery = updateClient
          .from('sub_users')
          .update({ permissions, is_active })
          .eq('id', sub_user_id);

        if (!isSuperAdmin) {
          if (!callerAgencyId) {
            return new Response(
              JSON.stringify({ error: 'Forbidden: caller has no agency' }),
              { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
          updateQuery = updateQuery.eq('agency_id', callerAgencyId);
        }

        const { data: subUser, error } = await updateQuery.select().single();

        if (error) throw error;

        console.log(`[manage-sub-users] Updated Sub ID: ${sub_user_id}`);

        return new Response(JSON.stringify({ sub_user: subUser }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      case 'delete': {
        // Use service role for Super Admin to bypass RLS; scope strictly by agency for agency owners
        const deleteClient = isSuperAdmin ? supabaseAdmin : supabaseClient;

        let fetchQuery = deleteClient
          .from('sub_users')
          .select('user_id')
          .eq('id', sub_user_id);

        if (!isSuperAdmin) {
          if (!callerAgencyId) {
            return new Response(
              JSON.stringify({ error: 'Forbidden: caller has no agency' }),
              { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
          fetchQuery = fetchQuery.eq('agency_id', callerAgencyId);
        }

        const { data: subUser } = await fetchQuery.single();

        if (!subUser) {
          throw new Error('Sub user not found');
        }

        // Delete auth user (this will cascade delete profile and sub_user)
        const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(subUser.user_id);
        if (deleteError) throw deleteError;

        console.log(`[manage-sub-users] Deleted Sub ID: ${sub_user_id}`);

        return new Response(JSON.stringify({ success: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      default:
        return new Response(JSON.stringify({ error: 'Invalid action' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
    }
  } catch (error) {
    console.error('[manage-sub-users] Error:', error);
    return new Response(JSON.stringify({ error: 'Request failed' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
