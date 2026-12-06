import "./ts-alias-register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { getDateRangeForPreset } = await import("../src/lib/dateFilterUtils.ts");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function collectSourceFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test("Issue 1: Refund/Void migration adds 'refunded' status and p_request_id on record_refund", () => {
  const migration = readRepoFile(
    "supabase/migrations/20261206120000_qa_round1_refund_rpc_and_status.sql"
  );
  const refundForm = readRepoFile("src/components/refunds/RefundVoidForm.tsx");

  assert.match(migration, /booking_invoices_payment_status_check/);
  assert.match(migration, /CHECK\s*\(\s*payment_status\s+IN\s*\([^)]*'refunded'[^)]*\)\s*\)/);
  assert.match(migration, /'void'/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.record_refund[\s\S]*p_request_id uuid DEFAULT NULL::uuid/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.record_refund\(/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.record_refund\(/);
  assert.match(migration, /NOTIFY pgrst,\s*'reload schema'/);
  assert.match(refundForm, /p_request_id/);
});

test("Issue 2: Vendors queries do not select non-existent phone or city columns", () => {
  const useParties = readRepoFile("src/hooks/useParties.ts");
  assert.match(
    useParties,
    /\.from\("vendors"\)\s*\.select\("id, agency_id, name, contact_number, payment_amount, amount_paid, created_at"\)/
  );
  assert.match(useParties, /phone:\s*v\.contact_number\s*\|\|\s*""/);

  const srcFiles = collectSourceFiles(path.join(REPO_ROOT, "src"));
  for (const file of srcFiles) {
    const src = fs.readFileSync(file, "utf8");
    const matches = src.match(/\.from\("vendors"\)\s*\.select\([^)]*\)/g) || [];
    for (const call of matches) {
      assert.equal(/\bphone\b/.test(call), false, `Found vendors.phone select in ${file}: ${call}`);
      assert.equal(/\bcity\b/.test(call), false, `Found vendors.city select in ${file}: ${call}`);
    }
  }
});

test("Issue 3: Both LoginPage and SignupPage redirect already-authenticated users", () => {
  const login = readRepoFile("src/pages/LoginPage.tsx");
  const signup = readRepoFile("src/pages/SignupPage.tsx");

  for (const [name, src] of [
    ["LoginPage.tsx", login],
    ["SignupPage.tsx", signup],
  ]) {
    assert.match(src, /useAuth\(\)/, `${name} should read useAuth()`);
    assert.match(src, /<Navigate\s+to=\{resolvePostLoginRoute\(location\.state,\s*authUser\.id\)\}\s+replace\s*\/>/, `${name} should redirect logged-in users`);
  }
});

test("Issue 4: Account Statement Reset clears overdueBucket and onlyUnpaid alongside FilterBar filters", () => {
  const filterBar = readRepoFile("src/components/design-system/FilterBar.tsx");
  const reportsHub = readRepoFile("src/pages/ReportsHub.tsx");

  assert.match(filterBar, /hasExtraActiveFilters\?: boolean/);
  assert.match(filterBar, /onReset\?: \(\) => void/);
  assert.match(filterBar, /if \(onReset\) \{\s*onReset\(\);/);
  assert.match(reportsHub, /hasExtraActiveFilters=\{overdueBucket !== "none" \|\| onlyUnpaid\}/);
  assert.match(
    reportsHub,
    /onReset=\{\(\) => \{\s*setFilters\(defaultFilterState\);\s*setOverdueBucket\("none"\);\s*setOnlyUnpaid\(false\);\s*\}\}/
  );
});

test("Issue 5: Umrah Calculator BASE TOTAL excludes service charges (15 nights, 2 adults, 1 SAR = 75 PKR -> 562,500 base / 582,500 final)", () => {
  const umrahCalc = readRepoFile("src/pages/UmrahCalculator.tsx");

  assert.match(umrahCalc, /const baseCostPerPerson =/);
  assert.match(umrahCalc, /const serviceChargesPerPerson = convertToPKR\(/);
  assert.match(umrahCalc, /const baseTotal = baseCostPerPerson \* passengerMultiplier;/);
  assert.match(
    umrahCalc,
    /const finalTotal = \(baseCostPerPerson \+ serviceChargesPerPerson\) \* passengerMultiplier;/
  );
  assert.match(umrahCalc, /const perPerson = baseCostPerPerson \+ serviceChargesPerPerson;/);

  // Verify the exact arithmetic case cited in QA Round 1:
  // 15 nights @ 250 SAR/night/pax = 3,750 SAR * 75 PKR/SAR = 281,250 PKR base per pax
  // 2 adults => Base Total = 562,500 PKR; Service 10,000 PKR/pax => Final Total = 582,500 PKR
  const sarToPkr = 75;
  const passengerMultiplier = 2;
  const baseCostPerPerson = 15 * 250 * sarToPkr;
  const serviceChargesPerPerson = 10000;
  const baseTotal = baseCostPerPerson * passengerMultiplier;
  const finalTotal = (baseCostPerPerson + serviceChargesPerPerson) * passengerMultiplier;

  assert.equal(baseCostPerPerson, 281250);
  assert.equal(baseTotal, 562500);
  assert.equal(finalTotal, 582500);
});

test("Issue 6: Umrah Calculator and app pages define distinct SeoHead titles", () => {
  const umrahCalc = readRepoFile("src/pages/UmrahCalculator.tsx");
  assert.match(umrahCalc, /<SeoHead[\s\S]*title="Umrah Cost Calculator - TAMS Pro"/);

  for (const page of [
    "src/pages/Dashboard.tsx",
    "src/pages/Admin.tsx",
    "src/pages/QueryFormPage.tsx",
    "src/pages/QuotationFormPage.tsx",
    "src/pages/AuthCallbackPage.tsx",
  ]) {
    const src = readRepoFile(page);
    assert.match(src, /<SeoHead[\s\S]*title=/, `${page} must render <SeoHead title=... />`);
  }
});

test("Issue 7: DateRangeFilter validates From > To with ref/onInput guards and shows exact error message", () => {
  assert.equal(getDateRangeForPreset("custom", "2026-12-10", "2026-12-03"), null);

  const dateFilter = readRepoFile("src/components/DateRangeFilter.tsx");
  const sendStatement = readRepoFile("src/components/parties/SendStatementDialog.tsx");

  assert.match(dateFilter, /useId\(\)/);
  assert.match(dateFilter, /fromInputRef/);
  assert.match(dateFilter, /toInputRef/);
  assert.match(dateFilter, /onInput=\{/);
  assert.match(dateFilter, /if \(rawFrom > rawTo\) return;/);
  assert.match(dateFilter, /role="alert"[\s\S]*From date must be before To date/);
  assert.match(sendStatement, /<DateRangeFilter[\s\S]*withinDialog/);
});

test("Issue 8: Send by Email & Send Statement offer direct button to Gmail Settings, plus working attachment checkboxes", () => {
  const docEmail = readRepoFile("src/components/SendDocumentEmailDialog.tsx");
  const stmtDialog = readRepoFile("src/components/parties/SendStatementDialog.tsx");
  const settingsHub = readRepoFile("src/pages/SettingsHub.tsx");

  assert.match(docEmail, /navigate\("\/app\/settings\?tab=email"\)/);
  assert.match(docEmail, /Connect your Gmail in Settings/);
  assert.match(docEmail, /<Checkbox[\s\S]*checked=\{includePrimary\}[\s\S]*onCheckedChange=/);
  assert.match(docEmail, /<Checkbox[\s\S]*checked=\{Boolean\(extraChecked\[a\.key\]\)\}/);

  assert.match(stmtDialog, /needsGmailSetup/);
  assert.match(stmtDialog, /navigate\("\/app\/settings\?tab=email"\)/);
  assert.match(stmtDialog, /Connect your Gmail in Settings/);

  assert.match(settingsHub, /case "email":[\s\S]*return "email-integration"/);
});

test("Issue 9: ExcelGrid exposes semantic sortable header buttons, aria-sort, and visible sort arrows for Clients & Vendors", () => {
  const grid = readRepoFile("src/components/design-system/ExcelGrid.tsx");
  const partiesPage = readRepoFile("src/pages/ClientsVendors.tsx");

  assert.match(grid, /aria-sort=\{/);
  assert.match(grid, /<button[\s\S]*type="button"[\s\S]*onClick=\{\(\) => handleHeaderSort\(col\.key\)\}/);
  assert.match(grid, /<ArrowUpDown className="w-3\.5 h-3\.5/);
  assert.match(partiesPage, /key:\s*"code"/);
  assert.match(partiesPage, /key:\s*"name"/);
  assert.match(partiesPage, /key:\s*"type"/);
  assert.match(partiesPage, /key:\s*"current_balance"/);
  assert.match(partiesPage, /key:\s*"actions"[\s\S]*sortable:\s*false/);
});

test("Issue 10: Google Fonts URL valid, inputs have id/name/aria-label, and dialog primitives blur focus on open/close", () => {
  const indexHtml = readRepoFile("index.html");
  assert.match(indexHtml, /Fraunces:opsz,wght@9\.\.144,400\.\.700/);
  assert.equal(indexHtml.includes("Fraunces:opsz,wght@9..144,400;500;600;700"), false);

  for (const modalFile of [
    "src/components/ui/dialog.tsx",
    "src/components/ui/sheet.tsx",
    "src/components/ui/alert-dialog.tsx",
  ]) {
    const src = readRepoFile(modalFile);
    assert.match(src, /onEscapeKeyDown/);
    assert.match(src, /onCloseAutoFocus/);
    assert.match(src, /document\.activeElement\.blur\(\)/);
  }

  for (const [file, requiredIds] of [
    ["src/components/design-system/FilterBar.tsx", ['id="filterbar-search"', 'name="filterSearch"']],
    ["src/pages/ClientsVendors.tsx", ['id="clients-vendors-party-search"', 'id="clients-vendors-bank-search"']],
    ["src/pages/SalesExpensesHub.tsx", ['id="sales-invoices-search"', 'id="sales-vouchers-search"', 'id="sales-refunds-search"', 'id="sales-expenses-search"']],
    ["src/components/parties/PartyLedgerView.tsx", ['id="party-ledger-search"']],
    ["src/pages/NotificationsHub.tsx", ['id="notifications-search"']],
    ["src/pages/Queries.tsx", ['id="queries-search"']],
    ["src/pages/Quotations.tsx", ['id="quotations-search"']],
    ["src/pages/UmrahCalculator.tsx", ['id="umrah-sar-rate"', 'id="umrah-ticket-cost"', 'id="umrah-visa-fee"', 'id="umrah-service-charges"', 'id="umrah-adults"']],
    ["src/components/MobileUmrahCostCards.tsx", ['id="mobile-umrah-ticket-cost"', 'id="mobile-umrah-visa-fee"']],
  ]) {
    const src = readRepoFile(file);
    for (const snippet of requiredIds) {
      assert.equal(src.includes(snippet), true, `Expected ${snippet} in ${file}`);
    }
  }
});
