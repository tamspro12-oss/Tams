import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { 
  Receipt, 
  TrendingUp, 
  TrendingDown,
} from "lucide-react";
import { format, parseISO } from "date-fns";
import { useVendorPaymentHistoryLocal } from "@/hooks/useLocalPaymentHistory";
import { useClients } from "@/hooks/useStorage";
import { isInvoiceVoidedOrRefunded } from "@/lib/accountingEngine";
import { DateRangeFilter, type DateRangeFilterValue } from "@/components/DateRangeFilter";
import { isDateWithinPreset } from "@/lib/dateFilterUtils";

interface VendorLedgerViewProps {
  vendorId: string;
  vendorName: string;
}

interface LedgerEntry {
  id: string;
  date: string;
  description: string;
  type: 'debit' | 'credit';
  amount: number;
  reference?: string;
  runningBalance?: number;
}

export function VendorLedgerView({ vendorId, vendorName }: VendorLedgerViewProps) {
  const { history, isLoading } = useVendorPaymentHistoryLocal(vendorId);
  const { clients } = useClients();
  const [dateFilter, setDateFilter] = useState<DateRangeFilterValue>({ preset: 'all' });

  // Build ledger entries from existing data (read-only)
  const ledgerEntries = useMemo((): LedgerEntry[] => {
    const entries: LedgerEntry[] = [];
    
    // Get vendor's active (non-void/non-refunded) client bookings as debits (what we owe)
    const vendorClients = clients.filter(
      (c) => c.vendor_id === vendorId && !isInvoiceVoidedOrRefunded(c)
    );
    vendorClients.forEach(client => {
      const purchasingPrice = Number(client.purchasing_price) || 0;
      if (purchasingPrice > 0) {
        entries.push({
          id: `booking-${client.id}`,
          date: client.flight_date || client.created_at || new Date().toISOString(),
          description: `Booking: ${client.name}${client.pnr ? ` (PNR: ${client.pnr})` : ''}`,
          type: 'debit',
          amount: purchasingPrice,
          reference: client.pnr || undefined,
        });
      }
    });

    // Add payment history as credits
    history.forEach(payment => {
      entries.push({
        id: `payment-${payment.id}`,
        date: payment.payment_date,
        description: payment.notes || 'Payment',
        type: 'credit',
        amount: Number(payment.payment_amount),
        reference: payment.payment_type === 'full' ? 'Full Payment' : 'Partial Payment',
      });
    });

    // Sort by date ascending
    entries.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    // Calculate running balance
    let runningBalance = 0;
    entries.forEach(entry => {
      if (entry.type === 'debit') {
        runningBalance += entry.amount;
      } else {
        runningBalance -= entry.amount;
      }
      entry.runningBalance = runningBalance;
    });

    return entries;
  }, [clients, history, vendorId]);

  // Filter entries by date via shared dateFilterUtils (Asia/Karachi)
  const filteredEntries = useMemo(() => {
    return ledgerEntries.filter((entry) =>
      isDateWithinPreset(
        entry.date,
        dateFilter.preset,
        dateFilter.customFrom,
        dateFilter.customTo
      )
    );
  }, [ledgerEntries, dateFilter]);

  // Calculate totals
  const totals = useMemo(() => {
    const totalDebits = filteredEntries
      .filter(e => e.type === 'debit')
      .reduce((sum, e) => sum + e.amount, 0);
    const totalCredits = filteredEntries
      .filter(e => e.type === 'credit')
      .reduce((sum, e) => sum + e.amount, 0);
    const balance = totalDebits - totalCredits;
    return { totalDebits, totalCredits, balance };
  }, [filteredEntries]);

  if (isLoading) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Receipt className="w-4 h-4" />
          <span>Vendor Ledger</span>
        </div>
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </div>
    );
  }

  if (ledgerEntries.length === 0) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Receipt className="w-4 h-4" />
          <span>Vendor Ledger</span>
        </div>
        <p className="text-sm text-muted-foreground italic">No transactions recorded</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Receipt className="w-4 h-4" />
          <span>Vendor Ledger ({filteredEntries.length} entries)</span>
        </div>
        
        <DateRangeFilter
          value={dateFilter}
          onChange={setDateFilter}
          defaultValue={{ preset: 'all' }}
          triggerClassName="h-8"
          align="end"
        />
      </div>

      {/* Ledger Table */}
      <div className="border rounded-lg overflow-hidden">
        <div className="max-h-[300px] overflow-y-auto">
          <Table>
            <TableHeader className="sticky top-0 bg-background z-10">
              <TableRow>
                <TableHead className="w-[100px]">Date</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right w-[100px]">Debit</TableHead>
                <TableHead className="text-right w-[100px]">Credit</TableHead>
                <TableHead className="text-right w-[110px]">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredEntries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="text-xs">
                    {format(parseISO(entry.date), "MMM d, yy")}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {entry.type === 'debit' ? (
                        <TrendingDown className="w-3.5 h-3.5 text-destructive shrink-0" />
                      ) : (
                        <TrendingUp className="w-3.5 h-3.5 text-success shrink-0" />
                      )}
                      <span className="text-sm truncate max-w-[200px]">{entry.description}</span>
                      {entry.reference && (
                        <Badge variant="outline" className="text-[10px] h-4 shrink-0">
                          {entry.reference}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right text-sm">
                    {entry.type === 'debit' && (
                      <span className="text-destructive font-medium">
                        ₨ {entry.amount.toLocaleString()}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm">
                    {entry.type === 'credit' && (
                      <span className="text-success font-medium">
                        ₨ {entry.amount.toLocaleString()}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm font-medium">
                    ₨ {(entry.runningBalance || 0).toLocaleString()}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Totals Footer */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-lg bg-muted/50 border">
        <div className="text-center">
          <p className="text-[10px] text-muted-foreground">Total Debits</p>
          <p className="text-sm font-bold text-destructive">
            ₨ {totals.totalDebits.toLocaleString()}
          </p>
        </div>
        <div className="text-center border-y py-1.5 sm:py-0 sm:border-y-0 sm:border-l sm:border-r">
          <p className="text-[10px] text-muted-foreground">Total Credits</p>
          <p className="text-sm font-bold text-success">
            ₨ {totals.totalCredits.toLocaleString()}
          </p>
        </div>
        <div className="text-center">
          <p className="text-[10px] text-muted-foreground">Balance</p>
          <p className={`text-sm font-bold ${totals.balance > 0 ? 'text-warning' : 'text-success'}`}>
            ₨ {Math.abs(totals.balance).toLocaleString()}
            {totals.balance > 0 ? ' Due' : totals.balance < 0 ? ' Cr' : ''}
          </p>
        </div>
      </div>
    </div>
  );
}
