import { supabase } from '@/integrations/supabase/client';
import { StorageProvider } from './types';
import { getAuthenticatedAgencyId } from '@/lib/agencyContext';
import { getCachedAgencyId } from '@/lib/cacheManager';

export class CloudStorageProvider implements StorageProvider {
  private async getAgencyId(explicitAgencyId?: string): Promise<string> {
    const cached = explicitAgencyId || getCachedAgencyId();
    if (cached) {
      return cached;
    }
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) {
      throw new Error('No active agency context found for authenticated user');
    }
    return agencyId;
  }

  // Clients
  async getClients(explicitAgencyId?: string): Promise<any[]> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { data, error } = await supabase
      .from('clients')
      .select('*')
      .eq('agency_id', agencyId)
      .order('created_at', { ascending: false });
    
    if (error) throw new Error(`Failed to fetch clients: ${error.message}`);
    return data || [];
  }

  async addClient(client: any, explicitAgencyId?: string): Promise<any> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { data, error } = await supabase
      .from('clients')
      .insert({ ...client, agency_id: agencyId })
      .select()
      .single();
    if (error) throw new Error(`Failed to add client: ${error.message}`);
    return data;
  }

  async updateClient(id: string, client: any): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('clients').update(client).eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to update client: ${error.message}`);
  }

  async deleteClient(id: string): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('clients').delete().eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to delete client: ${error.message}`);
  }

  // Bookings
  async getBookings(explicitAgencyId?: string): Promise<any[]> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { data, error } = await supabase
      .from('bookings')
      .select('*')
      .eq('agency_id', agencyId)
      .order('created_at', { ascending: false });
    
    if (error) throw new Error(`Failed to fetch bookings: ${error.message}`);
    return data || [];
  }

  async addBooking(booking: any, explicitAgencyId?: string): Promise<void> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { error } = await supabase.from('bookings').insert({ ...booking, agency_id: agencyId });
    if (error) throw new Error(`Failed to add booking: ${error.message}`);
  }

  async updateBooking(id: string, booking: any): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('bookings').update(booking).eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to update booking: ${error.message}`);
  }

  async deleteBooking(id: string): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('bookings').delete().eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to delete booking: ${error.message}`);
  }

  // Expenses
  async getExpenses(explicitAgencyId?: string): Promise<any[]> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { data, error } = await supabase
      .from('expenses')
      .select('*')
      .eq('agency_id', agencyId)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false });
    
    if (error) throw new Error(`Failed to fetch expenses: ${error.message}`);
    return data || [];
  }

  async addExpense(expense: any, explicitAgencyId?: string): Promise<void> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { error } = await supabase.from('expenses').insert({ ...expense, agency_id: agencyId }).select().single();
    if (error) throw new Error(`Failed to add expense: ${error.message}`);
  }

  async updateExpense(id: string, expense: any): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('expenses').update(expense).eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to update expense: ${error.message}`);
  }

  async deleteExpense(id: string): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('expenses').delete().eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to delete expense: ${error.message}`);
  }

  // Vendors
  async getVendors(explicitAgencyId?: string): Promise<any[]> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { data, error } = await supabase
      .from('vendors')
      .select('*')
      .eq('agency_id', agencyId)
      .order('created_at', { ascending: false });
    
    if (error) throw new Error(`Failed to fetch vendors: ${error.message}`);
    return data || [];
  }

  async addVendor(vendor: any, explicitAgencyId?: string): Promise<any> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { data, error } = await supabase
      .from('vendors')
      .insert({ ...vendor, agency_id: agencyId })
      .select()
      .single();
    if (error) throw new Error(`Failed to add vendor: ${error.message}`);
    return data;
  }

  async updateVendor(id: string, vendor: any): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('vendors').update(vendor).eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to update vendor: ${error.message}`);
  }

  async deleteVendor(id: string): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('vendors').delete().eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to delete vendor: ${error.message}`);
  }

  // Queries
  async getQueries(explicitAgencyId?: string): Promise<any[]> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { data, error } = await supabase
      .from('queries')
      .select('*')
      .eq('agency_id', agencyId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(`Failed to get queries: ${error.message}`);
    return data || [];
  }

  async addQuery(query: any, explicitAgencyId?: string): Promise<any> {
    console.log('CloudStorageProvider: addQuery called', query);
    const agencyId = await this.getAgencyId(explicitAgencyId);
    console.log('CloudStorageProvider: Agency ID retrieved', agencyId);
    
    const queryWithAgency = { ...query, agency_id: agencyId };
    console.log('CloudStorageProvider: Inserting query', queryWithAgency);
    
    const { data, error } = await supabase
      .from('queries')
      .insert(queryWithAgency)
      .select()
      .single();
    
    if (error) {
      console.error('CloudStorageProvider: Error inserting query', error);
      throw new Error(`Failed to add query: ${error.message}`);
    }
    
    console.log('CloudStorageProvider: Query added successfully', data);
    return data;
  }

  async updateQuery(id: string, query: any): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase
      .from('queries')
      .update(query)
      .eq('id', id)
      .eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to update query: ${error.message}`);
  }

  async deleteQuery(id: string): Promise<void> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { error } = await supabase.from('queries').delete().eq('id', id).eq('agency_id', agencyId);
    if (error) throw new Error(`Failed to delete query: ${error.message}`);
  }

  // Client Payment History
  async getClientPaymentHistory(clientId: string): Promise<any[]> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { data, error } = await supabase
      .from('client_payment_history')
      .select('*')
      .eq('agency_id', agencyId)
      .eq('client_id', clientId)
      .order('payment_date', { ascending: false });
    
    if (error) throw new Error(`Failed to fetch client payment history: ${error.message}`);
    return data || [];
  }

  async addClientPaymentHistory(payment: any, explicitAgencyId?: string): Promise<void> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { error } = await supabase
      .from('client_payment_history')
      .insert({ ...payment, agency_id: agencyId });
    
    if (error) throw new Error(`Failed to add client payment history: ${error.message}`);
  }

  // Vendor Payment History
  async getVendorPaymentHistory(vendorId: string): Promise<any[]> {
    const agencyId = await getAuthenticatedAgencyId();
    if (!agencyId) throw new Error('No active agency context found for authenticated user');
    const { data, error } = await supabase
      .from('vendor_payment_history')
      .select('*')
      .eq('agency_id', agencyId)
      .eq('vendor_id', vendorId)
      .order('payment_date', { ascending: false });
    
    if (error) throw new Error(`Failed to fetch vendor payment history: ${error.message}`);
    return data || [];
  }

  async addVendorPaymentHistory(payment: any, explicitAgencyId?: string): Promise<void> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const { error } = await supabase
      .from('vendor_payment_history')
      .insert({ ...payment, agency_id: agencyId });
    
    if (error) throw new Error(`Failed to add vendor payment history: ${error.message}`);
  }

  // Cleanup old data (older than 1 year)
  async cleanupOldData(explicitAgencyId?: string): Promise<void> {
    const agencyId = await this.getAgencyId(explicitAgencyId);
    const oneYearAgo = new Date();
    oneYearAgo.setDate(oneYearAgo.getDate() - 365);
    const dateStr = oneYearAgo.toISOString();

    await supabase.from('clients').delete().eq('agency_id', agencyId).lt('created_at', dateStr);
    await supabase.from('bookings').delete().eq('agency_id', agencyId).lt('created_at', dateStr);
    await supabase.from('expenses').delete().eq('agency_id', agencyId).lt('created_at', dateStr);
    await supabase.from('vendors').delete().eq('agency_id', agencyId).lt('created_at', dateStr);
    await supabase.from('queries').delete().eq('agency_id', agencyId).lt('created_at', dateStr);
  }
}

export const cloudStorage = new CloudStorageProvider();
