import { corsHeaders } from '../_shared/cors.ts';

const CURRENT_VERSION = '3.8.3'; // Update this with each deployment

Deno.serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    console.log('📱 Version check requested');

    const response = {
      version: CURRENT_VERSION,
      timestamp: new Date().toISOString(),
      changelog: {
        '3.8.3': [
          'Hardened sub-user & admin user creation with orphan agency cleanup and profile full_name listing',
          'Fixed lifetime subscription expiry handling in admin user management',
          'Added explicit error logging and handling for email credential decryption and updates',
          'Updated service worker & HTML cache-control headers and removed hardcoded Supabase fallbacks',
        ],
        '3.8.2': [
          'Added first-time notification permission soft-ask modal after initial policy acceptance',
          'Updated Notifications Preferences push status to show real browser state and unblock steps',
          'Restructured Settings -> Account into 3 sub-tabs (Admin & Sub-Users, Security & Password, Legal & Support) accessible to all agency admins',
          'Fixed session expiry 1970 display, added This device badge, and enforced global Logout All across all devices',
        ],
        '3.8.1': [
          'Defaulted public Umrah Cost Calculator Sharing Type to Sharing (including Reset defaults)',
          'Added Balance Direction toggle and colored summary to Opening Balance across all party forms',
          'Upgraded section and settings tab buttons with high-contrast brand teal styling and mobile scroll',
          'Unified smarter list search across invoices, vouchers, refunds, expenses, parties, banks, ledger, reports, quotations, queries, and notifications',
        ],
        '3.8.0': [
          'Removed B2B Agents section, routes, and navigation entries',
          'Faster authentication, persistent layout navigation, and unified query caching',
        ],
        '3.7.0': [
          'Unified shared navigation config across desktop sidebar, mobile bottom bar, and mobile More menu',
          'Updated mobile More menu routes: Vendors & Airlines opens Parties (Vendors), Financial Reports opens Reports, and Sales & Expenses exposes Invoice, Voucher, Refund, and Expense sub-sections',
          'Removed legacy routes and unused pages',
          'Improved Check Update to compare versions and force reload',
        ],
        '3.6.0': [
          'Mobile-only Install App button on public pages, header, and mobile navigation for instant home-screen installation',
          'Automatic zero-config build update detection across every deployment without disturbing saved data or login sessions',
          'Full mobile responsiveness optimization across all screens (320px-767px)',
        ],
        '3.5.1': [
          'Refactored Dashboard to ultra-clean, high-contrast SaaS layout (Linear/Stripe standard)',
          'Top KPI Metric Cards: balanced 3-column row (Total Bookings, Clients Pending Payment, Vendors Pending Payment) with aggregated B2C + B2B totals',
          'Quick Action Buttons: 2-row x 3-column responsive grid with new Umrah Calculator trigger',
          'New full-width Notifications Center with unread count badge, category icons, timestamps, and direct operational actions',
        ],
        '3.5.0': [
          'Complete Settings Redesign: clean zero-scroll layout with 5 prominent top tabs (Account, Branding, Email Integration, Storage & Backup, User Manual)',
          'Global removal of WhatsApp Integration, Meta credentials, and WhatsApp Business Number fields',
          'Relocated Theme Changer to Global Top Header Bar alongside Notification Bell and Online indicator',
          'Automatic responsive views globally: defaults to desktop layout on desktop screens and mobile on phones',
          'Template auto-population: Agency Name, Phone, and Email automatically populated from signup profile across Invoice, Booking, and Reminder templates',
          'Unified Email Integration: clean sub-tabs for Email Configuration, Email Logs History, and Email Cleanup',
        ],
        '3.4.1': [
          'Compact single-bar control header for Umrah Package Calculator',
          'Streamlined Passengers and Service Charges row with Profit field removed',
          'Root-cause fix for multi-hotel combination bug (all Makkah & Madinah hotels stay visible and counted in totals)',
          'Direct 1-click Quotation creation from calculator into quotation form',
        ],
        '3.4.0': [
          'Action-Driven Dashboard: 5-button Quick Actions bar for instant bookings, payments, quotes, queries, and expenses',
          'Financials Above-the-Fold: Unified B2C + B2B aggregations with Net Profit KPI card and clean 3-column financial & payables grid',
          'Conditional Actionable Alerts: Smart slim banner for urgent items, hiding automatically when clear of alerts',
          'Consolidated Navbar Notification Bell: Real-time tabs for Departures (Tickets & Umrah), Name Updates, Active Queries, and Tasks',
          'Interactive Empty States: Direct inline "+ Receive Payment" and "+ Pay Vendor" buttons inside alerts and payables widgets',
        ],
        '3.3.1': [
          'Sidebar-proof Umrah Calculator redesign using container queries',
          'Fintech-style unified layout with soft tints and tabular figures',
          'Shared hotel grid aligning Makkah & Madinah columns with header',
          'Equal 5-card layout for tickets, visas, transport, ziyarat & food',
          'Streamlined summary strip with prominent Final Total',
        ],
        '3.3.0': [
          'Redesigned Queries & Quotes Hub with primary Quotations tab and segmented pill switcher',
          'Full-page keyboard-first New Quotation & Query creation forms with shortcuts',
          'Manual free-text quotation numbering with uniqueness check and last-used helper',
          'Date Preset filtering (Today, Yesterday, Week, Month, Year, Custom Range)',
          'Instant Umrah Calculator package import and quotation-to-booking conversion',
        ],
        '3.2.1': [
          'Unified single-screen Umrah Package Calculator layout',
          'Keyboard-first data entry and shortcuts (Ctrl+S, Ctrl+Enter)',
        ],
        '3.2.0': [
          'Professional update system with iOS support',
          'Auto-sync and pull-to-refresh gestures',
          'Enhanced mobile experience with haptic feedback',
          'Improved performance and caching',
        ],
        '3.1.1': [
          'Improved mobile UI with better spacing',
          'Enhanced calculator layout for mobile',
          'Fixed Settings/Storage button accessibility',
        ],
      },
    };

    return new Response(
      JSON.stringify(response),
      { 
        headers: { 
          ...corsHeaders, 
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0'
        } 
      }
    );
  } catch (error) {
    console.error('❌ Version check error:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to check version' }),
      { 
        status: 500, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );
  }
});
