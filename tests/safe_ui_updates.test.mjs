import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  getDefaultOpeningBalanceDirection,
  sanitizeOpeningBalanceAmountInput,
  parseOpeningBalanceFromParty,
  resolveOpeningBalanceSignedValue,
  getOpeningBalanceDirectionMeta,
  formatOpeningBalanceHelper,
} from "../src/lib/openingBalanceDirection.ts";
import {
  stripLeadingZeros,
  stripAgencyCodeSegment,
  cleanPastedSearch,
  matchesDocumentNumber,
  matchesTextField,
  matchesSmartSearch,
} from "../src/lib/searchUtils.ts";
import { filterAccountStatementRows } from "../src/lib/accountStatementUtils.ts";
import { filterPartyLedgerRows, buildPartyLedger } from "../src/lib/partyLedger.ts";

const ROOT = process.cwd();

function readSrc(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// ============================================================================
// CHANGE 1: Default Sharing Type on PublicUmrahCalculatorPage
// ============================================================================
test("Change 1: PublicUmrahCalculatorPage defaults and resets to Sharing", () => {
  const src = readSrc("src/pages/PublicUmrahCalculatorPage.tsx");
  assert.match(src, /export const DEFAULT_SHARING_TYPE:\s*RoomType\s*=\s*"sharing"/);
  assert.match(src, /useState<RoomType>\(DEFAULT_SHARING_TYPE\)/);
  assert.match(src, /setRoomType\(DEFAULT_SHARING_TYPE\)/);
  assert.match(src, /sharing:\s*"Sharing"/);
  assert.match(src, /Hotel \/ Person \(\{sharingLabel\}\)/);
  assert.match(src, /Hotel \/ Person \(\$\{sharingLabel\}\): SAR/);
  assert.doesNotMatch(src, /DEFAULT_ROOM_TYPE/);
});

// ============================================================================
// CHANGE 2: Opening Balance Direction Helpers & Shared Component
// ============================================================================
test("Change 2: Opening balance direction defaults, parsing, and signed storage", () => {
  assert.equal(getDefaultOpeningBalanceDirection("client"), "receivable");
  assert.equal(getDefaultOpeningBalanceDirection("both"), "receivable");
  assert.equal(getDefaultOpeningBalanceDirection("vendor"), "payable");

  assert.equal(sanitizeOpeningBalanceAmountInput("-50,000.50abc"), "50000.50");
  assert.equal(sanitizeOpeningBalanceAmountInput("12.34.56"), "12.3456");

  // Default options preserve existing sign convention (client positive, vendor negative)
  assert.equal(resolveOpeningBalanceSignedValue("50000", "receivable"), 50000);
  assert.equal(resolveOpeningBalanceSignedValue("50000", "payable"), -50000);
  assert.equal(resolveOpeningBalanceSignedValue("0", "payable"), 0);
  assert.equal(resolveOpeningBalanceSignedValue("", "receivable"), 0);

  // Parsing existing party records preserves sign -> direction
  assert.deepEqual(parseOpeningBalanceFromParty(25000, "client"), {
    amountText: "25000",
    direction: "receivable",
  });
  assert.deepEqual(parseOpeningBalanceFromParty(-25000, "vendor"), {
    amountText: "25000",
    direction: "payable",
  });
  assert.deepEqual(parseOpeningBalanceFromParty(-5000, "client"), {
    amountText: "5000",
    direction: "payable",
  });
  assert.deepEqual(parseOpeningBalanceFromParty(5000, "vendor"), {
    amountText: "5000",
    direction: "receivable",
  });
  assert.deepEqual(parseOpeningBalanceFromParty(0, "vendor"), {
    amountText: "0",
    direction: "payable",
  });

  // Labels & order
  const clientOpts = getOpeningBalanceDirectionMeta("client");
  assert.equal(clientOpts[0].value, "receivable");
  assert.equal(clientOpts[0].label, "Client has to pay us");
  assert.equal(clientOpts[1].value, "payable");
  assert.equal(clientOpts[1].label, "We have to pay client (advance)");

  const vendorOpts = getOpeningBalanceDirectionMeta("vendor");
  assert.equal(vendorOpts[0].value, "payable");
  assert.equal(vendorOpts[0].label, "We have to pay vendor");
  assert.equal(vendorOpts[1].value, "receivable");
  assert.equal(vendorOpts[1].label, "Vendor has to pay us (advance given)");

  // Helper line formatting
  assert.deepEqual(formatOpeningBalanceHelper("50000", "receivable"), {
    text: "Receivable: PKR 50,000 (DR)",
    tone: "receivable",
  });
  assert.deepEqual(formatOpeningBalanceHelper("50000", "payable"), {
    text: "Payable: PKR 50,000 (CR)",
    tone: "payable",
  });
  assert.deepEqual(formatOpeningBalanceHelper("0", "receivable"), {
    text: "Opening balance: PKR 0 (Settled)",
    tone: "neutral",
  });
});

test("Change 2: AddPartyDialog uses shared OpeningBalanceField", () => {
  const addPartySrc = readSrc("src/components/parties/AddPartyDialog.tsx");
  assert.match(addPartySrc, /import \{ OpeningBalanceField \} from "@\/components\/parties\/OpeningBalanceField"/);
  assert.match(addPartySrc, /<OpeningBalanceField/);
});

// ============================================================================
// CHANGE 3: SectionTabs Shared Component & CSS Guardrails
// ============================================================================
test("Change 3: SectionTabs is wired across all target pages and CSS has scoped radius", () => {
  const indexCss = readSrc("src/index.css");
  assert.match(indexCss, /\.tams-nav-tab-list\s*\{[\s\S]*border-radius:\s*10px\s*!important/);
  assert.match(indexCss, /\.tams-nav-tab-btn\s*\{[\s\S]*border-radius:\s*8px\s*!important/);

  const targetFiles = [
    "src/pages/SalesExpensesHub.tsx",
    "src/pages/ClientsVendors.tsx",
    "src/pages/ReportsHub.tsx",
    "src/pages/LeadsQuotesHub.tsx",
    "src/pages/SettingsHub.tsx",
    "src/components/AccountSettings.tsx",
    "src/components/BrandingSettings.tsx",
    "src/components/EmailIntegration.tsx",
    "src/pages/NotificationsHub.tsx",
  ];

  for (const file of targetFiles) {
    const content = readSrc(file);
    assert.match(content, /from "@\/components\/ui\/SectionTabs"/, `${file} should import SectionTabs`);
  }
});

// ============================================================================
// CHANGE 4: Smarter List Search (Contains, Excludes Agency Code, Ignores Zeros)
// ============================================================================
test("Change 4: stripLeadingZeros, stripAgencyCodeSegment, and cleanPastedSearch", () => {
  assert.equal(stripLeadingZeros("00000004"), "4");
  assert.equal(stripLeadingZeros("0000"), "0");
  assert.equal(stripAgencyCodeSegment("INV-A00001-00000004"), "INV-00000004");
  assert.equal(stripAgencyCodeSegment("Voided INV-A00001-00000004"), "Voided INV-00000004");
  assert.equal(stripAgencyCodeSegment("CRV-00000006"), "CRV-00000006");

  // Preserves document number prefixes on paste while still stripping labels
  assert.equal(cleanPastedSearch("INV-A00001-00000004"), "INV-A00001-00000004");
  assert.equal(cleanPastedSearch("EXP-00000004"), "EXP-00000004");
  assert.equal(cleanPastedSearch("PNR: ABC123"), "ABC123");
  assert.equal(cleanPastedSearch("Invoice # INV-00000004"), "INV-00000004");
});

test("Change 4: matchesDocumentNumber excludes agency code and supports contains + leading zeros", () => {
  // Agency 1 invoice #4: INV-A00001-00000004
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "4"), true);
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "04"), true);
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", " 00000004 "), true);
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "INV-4"), true);
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "inv 04"), true);
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "INV-A00001-00000004"), true);

  // CRITICAL: "1" must NOT match INV-A00001-00000004 via the agency code A00001!
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "1"), false);
  // "1" SHOULD match INV-A00001-00000001 and INV-A00001-00000014
  assert.equal(matchesDocumentNumber("INV-A00001-00000001", "1"), true);
  assert.equal(matchesDocumentNumber("INV-A00001-00000014", "1"), true);
  // "4" SHOULD match INV-A00001-00000014 (contains)
  assert.equal(matchesDocumentNumber("INV-A00001-00000014", "4"), true);

  // Exact full number search for vouchers
  assert.equal(matchesDocumentNumber("CRV-00000006", "CRV-00000006"), true);
  assert.equal(matchesDocumentNumber("CRV-00000060", "CRV-00000006"), false);
  assert.equal(matchesDocumentNumber("CRV-00000006", "6"), true);
  assert.equal(matchesDocumentNumber("CRV-00000006", "06"), true);

  // Prefix-only search
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "INV"), true);
  assert.equal(matchesDocumentNumber("CRV-00000006", "CRV"), true);
  assert.equal(matchesDocumentNumber("CPV-00000002", "CPV"), true);
  assert.equal(matchesDocumentNumber("C-000004", "C"), true);
  assert.equal(matchesDocumentNumber("C-000004", "4"), true);
  assert.equal(matchesDocumentNumber("V-000012", "V"), true);
  assert.equal(matchesDocumentNumber("V-000012", "12"), true);
  // "a" should not match INV-A00001-00000004's agency segment
  assert.equal(matchesDocumentNumber("INV-A00001-00000004", "a"), false);
});

test("Change 4: matchesSmartSearch, filterAccountStatementRows, and filterPartyLedgerRows", () => {
  assert.equal(
    matchesSmartSearch(
      {
        docNumbers: ["INV-A00001-00000004"],
        textFields: ["Ali   Khan", "PK786", "0300-1234567"],
      },
      "  ali  khan "
    ),
    true
  );
  assert.equal(
    matchesSmartSearch(
      {
        docNumbers: ["INV-A00001-00000004"],
        textFields: ["Ali Khan", "PK786", "0300-2345678"],
      },
      "1"
    ),
    false
  );
  assert.equal(
    matchesTextField("Voided INV-A00001-00000004", "1"),
    false
  );
  assert.equal(
    matchesTextField("Voided INV-A00001-00000004", "4"),
    true
  );

  // Account Statement filter integration
  const rows = [
    {
      id: "inv_1",
      date: "2026-12-01",
      voucher_no: "INV-A00001-00000004",
      description: "Ticket Booking - Ali Khan",
      entry: "Sale",
      debit: 50000,
      credit: 0,
      balance: 50000,
      overdue_days: null,
      overdue_status: "Current",
      search_text: "pk786 ali khan ticket booking - ali khan",
    },
    {
      id: "inv_2",
      date: "2026-12-02",
      voucher_no: "INV-A00001-00000015",
      description: "Umrah Booking - Usman",
      entry: "Sale",
      debit: 90000,
      credit: 0,
      balance: 140000,
      overdue_days: null,
      overdue_status: "Current",
      search_text: "umr99 usman umrah booking - usman",
    },
  ];
  assert.equal(
    filterAccountStatementRows(rows, { datePreset: "all", searchQuery: "4" }).length,
    1
  );
  assert.equal(
    filterAccountStatementRows(rows, { datePreset: "all", searchQuery: "1" }).length,
    1
  );
  assert.equal(
    filterAccountStatementRows(rows, { datePreset: "all", searchQuery: "1" })[0].voucher_no,
    "INV-A00001-00000015"
  );

  // Party Ledger filter integration
  const ledger = buildPartyLedger({
    party: { id: "p1", name: "Ali Khan", type: "client", opening_balance: 0, current_balance: 50000 },
    bookingInvoices: [
      {
        id: "b1",
        invoice_no: "INV-A00001-00000004",
        invoice_date: "2026-12-01",
        party_id: "p1",
        client_amount: 50000,
        service: "Ticket",
      },
    ],
  });
  assert.equal(filterPartyLedgerRows(ledger, { referenceSearch: "4" }).rowsNewestFirst.length, 1);
  assert.equal(filterPartyLedgerRows(ledger, { referenceSearch: "1" }).rowsNewestFirst.length, 0);
});

test("Phase 2 surface scan: NotificationsHub, SearchableSelect, and version 3.8.1 sync", () => {
  const notifSrc = readSrc("src/pages/NotificationsHub.tsx");
  assert.match(notifSrc, /matchesSmartSearch/);
  assert.match(notifSrc, /cleanPastedSearch/);

  const selectSrc = readSrc("src/components/ui/SearchableSelect.tsx");
  assert.match(selectSrc, /matchesSmartSearch/);

  const pkg = JSON.parse(readSrc("package.json"));
  assert.ok(pkg.version);

  const vmSrc = readSrc("src/lib/versionManager.ts");
  assert.match(vmSrc, /"3\.8\.1":/);
  assert.ok(vmSrc.includes(`"${pkg.version}":`));

  const edgeSrc = readSrc("supabase/functions/app-version/index.ts");
  assert.ok(edgeSrc.includes(`CURRENT_VERSION = '${pkg.version}'`));
});

